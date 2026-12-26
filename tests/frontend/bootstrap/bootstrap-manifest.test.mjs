import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { createHarness, jsRoot } from '../helpers/harness.mjs';

// @babel/parser ships with the istanbul-lib-instrument devDependency; resolve it through that package.
const { parse } = createRequire(createRequire(import.meta.url).resolve('istanbul-lib-instrument'))('@babel/parser');
const manifestFiles = () => JSON.parse(readFileSync(resolve(jsRoot, 'component-scripts.json'), 'utf8')).filter(entry => !entry.startsWith('//'));

/** Comments and white space, `(() => {`, …, `})();`, comments and white space: what the build writes. */
const BUILT = /^(?:\s|\/\/[^\n]*\n)*\((\(\) => \{[^]*\})\)\(\);(?:\s|\/\/[^\n]*(?:\n|$))*$/;
/**
 * Whether the source is surely one arrow function called once. V8 answers it far faster than a parser written in
 * JavaScript: between `?` and `:` only one assignment expression fits (no second statement, no comma), and nothing
 * can follow the block of an arrow function in one. A source of another form is left to the parser.
 */
function isOneArrowIife(source) {
  const [, callee] = BUILT.exec(source) ?? [];
  if (!callee) return false;
  try { new vm.Script(`(0 ?\n${callee}\n: 0)`); return true; } catch { return false; }
}

/**
 * Dev mode and the fallback loader run each module as its own classic script, unwrapped, so its
 * top level must be exactly one IIFE: no directive, declaration or other statement there.
 * @param {string} source The module's source.
 * @param {string} filename Its path, for error messages.
 * @returns {string|null} What breaks the rule, or null.
 */
function unwrappedProblem(source, filename) {
  try { new vm.Script(source, { filename }); } catch (error) { return `does not compile as a classic script: ${error.message}`; }
  if (isOneArrowIife(source)) return null;
  const { program } = parse(source, { sourceType: 'script' });
  if (program.directives.length) return `has a top-level ${program.directives[0].value.value} directive`;
  const [statement, ...rest] = program.body;
  if (rest.length || statement?.type !== 'ExpressionStatement') return `top level is ${program.body.map(node => node.type).join(', ') || 'empty'}, not one IIFE`;
  const call = statement.expression;
  if (call.type !== 'CallExpression' || !['FunctionExpression', 'ArrowFunctionExpression'].includes(call.callee.type)) return `top-level expression is ${call.type}, not an IIFE`;
  return null;
}

// The production bundle runs every js/component-scripts.json entry in order, each wrapped
// in its own function (Features/Platform/Services/ClientScriptBundle.cs); the harness load() uses that
// wrapper. Host stubs are only what plugin.js provides before the component stage. Browsers get the minified twins,
// and no other test of a normal run starts those.
for (const packed of [false, true]) test(`every manifest module loads in bundle order without load-time errors${packed ? ', as it is packed for browsers' : ''}`, async t => {
  const manifest = manifestFiles();
  assert.ok(manifest.length > 100);
  const cdnUrl = (source, path) => `http://jellyfin.test/JellyfinEnhanced/cdn/${source}/${path}`;
  const h = createHarness({
    JE: {
      pluginConfig: {}, userConfig: {}, translations: {}, currentSettings: {}, state: { activeShortcuts: {} },
      t: key => key, icon: () => '', IconName: {}, escapeHtml: value => String(value ?? ''),
      cdn: { url: cdnUrl, selfhst: file => cdnUrl('selfhst', file), flagPng: code => cdnUrl('flagcdn', code), flagSvg: code => cdnUrl('flag-icons', code), font: name => `http://jellyfin.test/JellyfinEnhanced/fonts/${name}` }
    },
    // jsdom lacks ResizeObserver; every supported browser has it.
    globals: { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } }
  });
  t.after(() => h.close());
  const failures = [];
  for (const path of manifest) {
    try { h.load(path, packed); } catch (error) { failures.push(`${path}: ${error?.message ?? error}`); }
  }
  // Let deferred startup work (timers, promise chains) run inside the window, so an error it
  // throws is reported by close() instead of being lost when the realm is torn down.
  await new Promise(done => setTimeout(done, 300));
  assert.deepEqual(failures, []);
});

test('every manifest module is a single top-level IIFE when loaded unwrapped', () => {
  const problems = manifestFiles().map(path => [path, unwrappedProblem(readFileSync(resolve(jsRoot, path), 'utf8'), path)]).filter(([, problem]) => problem);
  assert.deepEqual(problems, []);
});

// Browsers keep a script's source text for the life of the page, at two bytes per character once one character is
// above U+00FF. The build writes such characters as escapes (scripts/client-build.mjs), except in a regular expression
// literal: write one there as \uXXXX, or build the expression from a string.
test('every minified twin the bundle serves is ASCII', () => {
  const problems = [];
  for (const path of manifestFiles()) {
    const twin = readFileSync(resolve(jsRoot, '../min/js', path), 'utf8');
    const at = twin.search(/[^\x00-\x7f]/);
    if (at >= 0) problems.push(`${path}: ${twin.slice(Math.max(0, at - 40), at + 20)}`);
  }
  assert.deepEqual(problems, []);
});

test('the check of a single top-level IIFE rejects everything else', () => {
  assert.equal(unwrappedProblem('// a\n(() => {\n  f(() => {});\n})();\n// b', 'x.js'), null);
  assert.equal(unwrappedProblem('(function () {})();', 'x.js'), null);
  for (const [source, problem] of [
    ['"use strict";\n(() => {\n})();', /top-level use strict directive/], ['(() => {\n})();\n(() => {\n})();', /not one IIFE/],
    ['(() => {\n})(), (() => {\n})();', /top-level expression is SequenceExpression/], ['(() => {\n}, () => {\n})();', /top-level expression is CallExpression/],
    ['(() => {\n})();\nvar x = (() => {\n})();', /not one IIFE/], ['(() => {})\n(() => {})();', /top-level expression is CallExpression/],
    ['f(() => {\n});', /top-level expression is CallExpression/], ['', /top level is empty/], ['(() => {\n)();', /does not compile/],
  ]) assert.match(unwrappedProblem(source, 'x.js') ?? 'no problem', problem, source);
});
