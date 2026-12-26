// canopy K1b, checked on the committed outputs and in fixture builds:
// - each module of client/shared-modules.json is inlined by its provider, which publishes it; every other component
//   script that uses it carries a stub and loads after the provider, unless its component group does not load the
//   provider's (js/component-groups.json, upstream abcaa16d): such a script inlines its own copy;
// - shared modules hold no state: no top-level state in their runtime import closure (the build's own check), and no
//   client source mutates one of their top-level object, array or collection bindings;
// - the build rejects a stateful module and a consumer listed before its provider.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import { buildClient, minDirectory, repositoryRoot } from '../../scripts/client-build.mjs';
import { analyseSharedModule, sharedModuleId, statefulTopLevel } from '../../scripts/client/shared-modules.mjs';
import { fixtureConfig } from './helpers/fixture-config.mjs';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const esbuild = require('esbuild');
const plugin = join(repositoryRoot, 'Jellyfin.Plugin.JellyfinEnhanced');
const manifest = JSON.parse(readFileSync(join(repositoryRoot, 'client/shared-modules.json'), 'utf8'));
const modules = Object.entries(manifest.modules).map(([source, provider]) => ({ source, provider: provider.slice('js/'.length) }));
const componentScripts = JSON.parse(readFileSync(join(plugin, 'js/component-scripts.json'), 'utf8'))
  .map(item => item.trim()).filter(item => item && !item.startsWith('//'));
const texts = new Map();   // the committed outputs, read once
const read = path => { if (!texts.has(path)) texts.set(path, readFileSync(join(plugin, path), 'utf8')); return texts.get(path); };
/** Whether every page that runs `path` has run `provider` (the provider is in core, or in path's group or one it is after). */
const groupsFile = JSON.parse(readFileSync(join(plugin, 'js/component-groups.json'), 'utf8')).groups;
const groupOf = new Map(groupsFile.flatMap(group => group.modules.map(module => [module, group.id])));
const afterOf = new Map(groupsFile.map(group => [group.id, (group.after || []).filter(id => id !== 'core')]));
const closure = id => { const seen = new Set([id]); const walk = g => (afterOf.get(g) || []).forEach(up => { if (!seen.has(up)) { seen.add(up); walk(up); } }); walk(id); return seen; };
const loads = (path, provider) => !groupOf.has(provider) || closure(groupOf.get(path) || 'core').has(groupOf.get(provider));

test('each shared module is inlined by its provider and by scripts whose group does not load it, and every script reading the published copy loads after it', () => {
  assert.ok(modules.length >= 20, `expected the shared modules, found ${modules.length}`);
  for (const { source, provider } of modules) {
    // esbuild labels each module of a readable output with its path; stubs carry the generated-module label instead.
    const carriers = componentScripts.filter(path => read(`js/${path}`).includes(`\n  // ${source}\n`));
    assert.ok(carriers.includes(provider), `${source}: not inlined by its provider ${provider}`);
    for (const path of carriers) if (path !== provider) assert.ok(!loads(path, provider), `${source}: inlined by ${path}, whose group loads ${provider}`);
    const id = JSON.stringify(sharedModuleId(source));
    for (const tree of ['js', `${minDirectory}/js`]) {
      assert.ok(read(`${tree}/${provider}`).includes(`${id}:`), `${tree}/${provider} publishes ${source}`);
    }
    const consumers = componentScripts.filter(path => read(`js/${path}`).includes(`\n  // client/generated-shared/stub/${source}\n`));
    assert.ok(consumers.length >= 1, `${source}: no consumer`);
    for (const path of consumers) {
      assert.ok(componentScripts.indexOf(path) > componentScripts.indexOf(provider), `${path} loads before ${provider}`);
      assert.ok(loads(path, provider), `${path} reads ${source} from ${provider}, which its group does not load`);
      assert.ok(read(`${minDirectory}/js/${path}`).includes(id), `${minDirectory}/js/${path} reads ${id}`);
    }
  }
});

test('outside the component scripts nothing reads a shared module (contracts/bootstrap.js keeps its own schema)', () => {
  const walk = dir => require('node:fs').readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : [relative(join(plugin, 'js'), join(dir, entry.name)).split('\\').join('/')]);
  const readers = walk(join(plugin, 'js')).filter(path => path.endsWith('.js') && !componentScripts.includes(path) && read(`js/${path}`).includes('// client/generated-shared/stub/'));
  assert.deepEqual(readers, []);
  assert.ok(read('js/contracts/bootstrap.js').includes('\n  // client/src/contracts/schema.ts\n'));
});

/** Every top-level const of `source` bound to an object, array or collection: what could be shared mutable state. */
function mutableBindings(source) {
  return source.statements.filter(ts.isVariableStatement).flatMap(statement => [...statement.declarationList.declarations]).filter(declaration => {
    let value = declaration.initializer;
    while (value && (ts.isAsExpression(value) || ts.isSatisfiesExpression(value) || ts.isParenthesizedExpression(value))) value = value.expression;
    return value && ts.isIdentifier(declaration.name)
      && (ts.isObjectLiteralExpression(value) || ts.isArrayLiteralExpression(value) || ts.isNewExpression(value) || ts.isCallExpression(value));
  }).map(declaration => declaration.name);
}

/**
 * The names one parsed file gives to exported things: [the name it had, the name it gets], in import and export
 * specifiers, default imports and exports, and `import A = B.C`.
 */
function renamings(source) {
  return source.statements.flatMap(statement => {
    if (ts.isExportAssignment(statement)) return ts.isIdentifier(statement.expression) ? [[statement.expression.text, 'default']] : [];
    if (ts.isImportEqualsDeclaration(statement)) {
      const target = statement.moduleReference;
      return [[ts.isExternalModuleReference(target) ? 'default' : (ts.isQualifiedName(target) ? target.right : target).text, statement.name.text]];
    }
    const clause = ts.isImportDeclaration(statement) ? statement.importClause : ts.isExportDeclaration(statement) ? statement : undefined;
    const bindings = clause?.namedBindings ?? clause?.exportClause;
    return [...(clause?.name && ts.isImportDeclaration(statement) ? [['default', clause.name.text]] : []),
      ...(bindings && !ts.isNamespaceImport(bindings) && !ts.isNamespaceExport(bindings)
        ? bindings.elements.map(({ propertyName, name }) => [(propertyName ?? name).text, name.text]) : [])];
  });
}

/**
 * A program in which every reference to a table resolves as in one over all client sources, and only what that takes.
 * A reference is an identifier with the table's name, or with one an import or export gives it (`renamings`, followed
 * to the end). A file that contains none of these names has no reference: it is empty here, unless it may pass a table
 * on (`export *`). `mentioning` lists the files that contain one of `names`. No lib.*.d.ts is needed to resolve them.
 * `sources` maps each client file to its text.
 */
function programAround(tableNames, sources, compilerOptions) {
  const names = new Set(tableNames);
  const trees = new Map();   // parsed once, for the names and for the program
  const tree = (file, text = sources.get(file)) => {
    if (!trees.has(file)) trees.set(file, ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true));
    return trees.get(file);
  };
  // What the parser reads: an identifier or a quoted name may be written with escapes.
  const plain = [...sources].map(([file, text]) => [file, !/\\[ux]/.test(text) ? text
    : text.replace(/\\(?:u\{([\da-f]+)\}|u([\da-f]{4})|x([\da-f]{2}))/gi, (all, ...codes) => {
      const code = parseInt(codes[0] ?? codes[1] ?? codes[2], 16);
      return code > 0x10ffff ? all : String.fromCodePoint(code);
    })]);
  let mentioning;
  for (let size = -1; size !== names.size;) {
    size = names.size;
    const mention = new RegExp(`(?<![\\w$])(?:${[...names].map(name => name.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('|')})(?![\\w$])`);
    mentioning = plain.filter(([, text]) => mention.test(text)).map(([file]) => file);
    // A default import does not contain the name `default`: once a table has that name, any file may import it.
    const pairs = (names.has('default') ? [...sources.keys()] : mentioning).flatMap(file => renamings(tree(file)));
    for (let before = -1; before !== names.size;) { before = names.size; for (const [from, to] of pairs) if (names.has(from)) names.add(to); }
  }
  const options = { ...compilerOptions, noEmit: true, noLib: true, lib: undefined };
  const kept = new Set([...mentioning, ...[...sources].filter(([, text]) => /export(?:\s|\/\*[\s\S]*?\*\/|\/\/.*)*\*/.test(text)).map(([file]) => file)]);
  const host = ts.createCompilerHost(options);
  host.getSourceFile = (file, languageVersion) => {
    if (!kept.has(file)) return ts.createSourceFile(file, 'export {};', languageVersion, true);
    languageVersion.setExternalModuleIndicator?.(tree(file));   // the options decide what counts as a module
    return tree(file);
  };
  return { program: ts.createProgram([...kept], options, host), names, mentioning };
}

/** Every client source and the options they are checked with. */
function clientSources() {
  const config = ts.readConfigFile(join(repositoryRoot, 'client/tsconfig.json'), ts.sys.readFile);
  const { fileNames, options } = ts.parseJsonConfigFileContent(config.config, ts.sys, join(repositoryRoot, 'client'));
  return { sources: new Map(fileNames.map(file => [file, readFileSync(file, 'utf8')])), options };
}

/** The tables of the `closure` files (paths under `root`), and every place in `sources` that mutates one. */
function tableMutations(root, closure, sources, compilerOptions) {
  const parse = file => ts.createSourceFile(file, readFileSync(join(root, file), 'utf8'), ts.ScriptTarget.Latest);
  const { program, names, mentioning } = programAround(closure.flatMap(file => mutableBindings(parse(file)).map(name => name.text)), sources, compilerOptions);
  const checker = program.getTypeChecker();
  // (A closure file that is not in the program has no table.)
  const targets = new Map(closure.flatMap(file => mutableBindings(program.getSourceFile(join(root, file)) ?? parse(file))
    .map(name => [checker.getSymbolAtLocation(name), `${file}:${name.text}`])));
  const MUTATORS = new Set(['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin', 'set', 'add', 'delete', 'clear']);
  const ASSIGN = node => ts.isBinaryExpression(node.parent) && node.parent.left === node
    && node.parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment;
  const mutations = [];
  for (const sf of mentioning.map(file => program.getSourceFile(file))) {
    if (sf.isDeclarationFile) continue;
    (function visit(node) {
      if (ts.isIdentifier(node) && names.has(node.text)) {
        let symbol = checker.getSymbolAtLocation(node);
        if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
        const name = symbol && targets.get(symbol);
        if (name) {
          // The binding itself or any member path under it, e.g. TABLE.a.b.
          let top = node;
          while ((ts.isPropertyAccessExpression(top.parent) || ts.isElementAccessExpression(top.parent)) && top.parent.expression === top) {
            if (ts.isPropertyAccessExpression(top.parent) && ts.isCallExpression(top.parent.parent) && top.parent.parent.expression === top.parent
              && MUTATORS.has(top.parent.name.text)) mutations.push(`${name}: .${top.parent.name.text}() at ${relative(root, sf.fileName)}`);
            top = top.parent;
          }
          const parent = top.parent;
          const where = `${relative(root, sf.fileName)}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1}`;
          if (top !== node && ASSIGN(top)) mutations.push(`${name}: assigned at ${where}`);
          if (ts.isDeleteExpression(parent) || ((ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent))
            && [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(parent.operator))) mutations.push(`${name}: updated at ${where}`);
          if (ts.isCallExpression(parent) && parent.arguments[0] === top
            && /^Object\.(assign|defineProperty|defineProperties|setPrototypeOf)$/.test(parent.expression.getText(sf))) mutations.push(`${name}: ${parent.expression.getText(sf)} at ${where}`);
        }
      }
      ts.forEachChild(node, visit);
    })(sf);
  }
  return { tables: [...targets.values()], mutations };
}

test('shared modules hold no state: nothing at top level, and no client source mutates their constant tables', async () => {
  const closure = [...new Set((await Promise.all(modules.map(({ source }) => analyseSharedModule(esbuild, repositoryRoot, source)))).flatMap(item => item.closure))];
  assert.deepEqual(statefulTopLevel(ts, repositoryRoot, closure, manifest.reviewed), []);
  const { sources, options } = clientSources();
  const { tables, mutations } = tableMutations(repositoryRoot, closure, sources, options);
  assert.ok(tables.length > 10, 'the constant tables were found');
  assert.deepEqual(mutations, []);
});

test('a mutation of a constant table is found under every name the table can be given', t => {
  const root = mkdtempSync(join(tmpdir(), 'je-shared-names-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const table = 'export const TABLE = { a: 1 };\n';
  const forms = {   // the files between the table and the last one, which mutates it
    own: ["import { TABLE } from './table';\nTABLE.a = 2;"],
    renamed: ["import { TABLE as other } from './table';\nother.a = 2;"],
    comment: ["export { TABLE as /* seerr */ Other } from './table';", "import { Other } from './0';\nOther.a = 2;"],
    chain: ["export { TABLE as One } from './table';", "export { One as Two } from './0';", "import { Two as three } from './1';\nthree.a = 2;"],
    star: ["export * from './table';", "export /* all */ * from './0';", "import { TABLE as other } from './1';\nother.a = 2;"],
    defaultSpecifier: ["export { TABLE as default } from './table';", "import statuses from './0';\nstatuses.a = 2;"],
    defaultChain: ["export { TABLE as default } from './table';", "export { default } from './0';", "export { default as Named } from './1';", "import { Named } from './2';\nNamed.a = 2;"],
    defaultStatement: ["import { TABLE } from './table';\nexport default TABLE;", "import statuses from './0';\nstatuses.a = 2;"],
    string: ["export { TABLE as 'a (table)' } from './table';", "import { 'a (table)' as odd } from './0';\nodd.a = 2;"],
    escaped: ["import { T\\u0041BLE as other } from './table';\nother.a = 2;"],
    importEquals: ["import * as all from './table';\nimport short = all.TABLE;\nshort.a = 2;"],
  };
  const found = Object.entries(forms).map(([form, files]) => {
    const dir = join(root, form);
    mkdirSync(dir);
    const sources = new Map([['table', table], ...files.map((text, index) => [String(index), text]),
      ['unrelated', "import other from './nowhere';\nother.a = 2;"]].map(([name, text]) => [join(dir, `${name}.ts`), text]));
    for (const [file, text] of sources) writeFileSync(file, text);
    const options = { module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, target: ts.ScriptTarget.ES2022, types: [] };
    return [form, tableMutations(dir, ['table.ts'], sources, options).mutations];
  });
  assert.deepEqual(Object.fromEntries(found), Object.fromEntries(Object.entries(forms).map(([form, files]) =>
    [form, [`table.ts:TABLE: assigned at ${files.length - 1}.ts:${files.at(-1).split('\n').length}`]])));
});

test('statefulTopLevel reports module state and accepts constants, functions and reviewed bindings', t => {
  const root = mkdtempSync(join(tmpdir(), 'je-shared-state-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (path, content) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), content); };
  put('a.ts', [
    "import type { X } from './x';", 'export type Y = X;', 'export interface Z { a: number }',
    'export function f() { return 1; }', 'export const g = () => 2;', "export const T = Object.freeze({ a: 1, b: 'x', c: [1, 2] });",
    'export const R = /a/i;', 'export const N = -1;', 'const tpl = `x${N}`;',
  ].join('\n'));
  put('b.ts', [
    'let counter = 0;', 'export const cache = new Map();', 'const W = new WeakMap();', 'export class E extends Error {}',
    "if (typeof window === 'undefined') throw new Error('no window');", 'const G = /a/g;', 'const built = make();', 'function make() { return {}; }',
  ].join('\n'));
  assert.deepEqual(statefulTopLevel(ts, root, ['a.ts']), []);
  assert.deepEqual(statefulTopLevel(ts, root, ['b.ts']).map(finding => finding.split(': ').slice(1, 2)[0]), [
    'counter', 'cache', 'W', 'E', 'line 5', 'G', 'built']);
  assert.deepEqual(statefulTopLevel(ts, root, ['b.ts'], { 'b.ts': { bindings: ['E', 'bu*'], reason: 'reviewed' } }).length, 5);
});

/** A tiny project with two component scripts reading one module. */
function fixture(t, order, moduleSource = 'export const greet = (name: string) => `hi ${name}`;\nexport const unused = 1;\n') {
  const root = mkdtempSync(join(tmpdir(), 'je-shared-build-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (path, content) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), content); };
  put('client/tsconfig.json', fixtureConfig({ dom: true }));   // host/context.ts uses DOM types
  put('client/src/host/context.ts', readFileSync(join(repositoryRoot, 'client/src/host/context.ts')));
  put('client/src/contracts/generated.ts', 'export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };\n');
  put('client/src/greet.ts', moduleSource);
  put('client/src/first.ts', "import { greet } from './greet';\n(window as unknown as { first: string }).first = greet('first');\n");
  put('client/src/second.ts', "import { greet } from './greet';\n(window as unknown as { second: string }).second = greet('second');\n");
  put('client/entries/core.json', JSON.stringify({ 'js/a/first.js': 'client/src/first.ts', 'js/a/second.js': 'client/src/second.ts' }));
  if (order) put('Jellyfin.Plugin.JellyfinEnhanced/js/component-scripts.json', JSON.stringify(order));
  put('client/shared-modules.json', JSON.stringify({ modules: { 'client/src/greet.ts': 'js/a/first.js' } }));
  return { root, put, js: path => readFileSync(join(root, 'Jellyfin.Plugin.JellyfinEnhanced', path), 'utf8') };
}

test('a fixture build ships the module once: the provider publishes, the consumer reads it, and both run', async t => {
  const f = fixture(t, ['a/first.js', 'a/second.js']);
  await buildClient({ root: f.root });
  for (const tree of ['js', `${minDirectory}/js`]) {
    const window = { JellyfinEnhanced: {} };
    window.window = window;
    runInNewContext(f.js(`${tree}/a/first.js`), window);
    const registry = window.JellyfinEnhanced.core.sharedModules;
    assert.deepEqual(Object.keys(window.JellyfinEnhanced.core), [], `${tree}: published non-enumerable`);
    assert.equal(typeof registry.greet.greet, 'function');
    const published = registry.greet;
    runInNewContext(f.js(`${tree}/a/second.js`), window);
    assert.deepEqual([window.first, window.second], ['hi first', 'hi second']);
    assert.equal(registry.greet, published);
    runInNewContext(f.js(`${tree}/a/first.js`), window);
    assert.equal(registry.greet, published, `${tree}: a second publish keeps the existing copy`);
  }
  assert.doesNotMatch(f.js('js/a/second.js'), /`hi \$\{name\}`/, 'the consumer does not inline the module');
  assert.doesNotMatch(f.js(`${minDirectory}/js/a/second.js`), /"unused"/, 'an export nobody imports costs the consumer nothing');
  const lonely = { JellyfinEnhanced: {} };
  lonely.window = lonely;
  assert.throws(() => runInNewContext(f.js('js/a/second.js'), lonely), /greet is not in JE\.core\.sharedModules: load its provider first/);
  await buildClient({ root: f.root, check: true });
});

test('the build rejects a consumer listed before its provider, and a module with state', async t => {
  const early = fixture(t, ['a/second.js', 'a/first.js']);
  await assert.rejects(buildClient({ root: early.root }), /js\/a\/second\.js uses client\/src\/greet\.ts but loads before its provider js\/a\/first\.js/);
  const stateful = fixture(t, ['a/first.js', 'a/second.js'], 'let calls = 0;\nexport const greet = (name: string) => `hi ${name} ${++calls}`;\n');
  await assert.rejects(buildClient({ root: stateful.root }), /client\/src\/greet\.ts: calls: a let\/var binding/);
});

test('a tree without js/component-scripts.json has no component scripts, so nothing is shared', async t => {
  const f = fixture(t, null);
  await buildClient({ root: f.root });
  assert.match(f.js('js/a/second.js'), /`hi \$\{name\}`/, 'each output inlines the module, as before K1b');
  await buildClient({ root: f.root, check: true });
});
