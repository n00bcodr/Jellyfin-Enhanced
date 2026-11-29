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

/**
 * Dev mode and the fallback loader run each module as its own classic script, unwrapped, so its
 * top level must be exactly one IIFE: no directive, declaration or other statement there.
 * @param {string} source The module's source.
 * @param {string} filename Its path, for error messages.
 * @returns {string|null} What breaks the rule, or null.
 */
function unwrappedProblem(source, filename) {
  try { new vm.Script(source, { filename }); } catch (error) { return `does not compile as a classic script: ${error.message}`; }
  const { program } = parse(source, { sourceType: 'script' });
  if (program.directives.length) return `has a top-level ${program.directives[0].value.value} directive`;
  const [statement, ...rest] = program.body;
  if (rest.length || statement?.type !== 'ExpressionStatement') return `top level is ${program.body.map(node => node.type).join(', ') || 'empty'}, not one IIFE`;
  const call = statement.expression;
  if (call.type !== 'CallExpression' || !['FunctionExpression', 'ArrowFunctionExpression'].includes(call.callee.type)) return `top-level expression is ${call.type}, not an IIFE`;
  return null;
}

// The production bundle runs every js/component-scripts.json entry in order, each wrapped
// in its own function (Services/ClientScriptBundle.cs); the harness load() uses that
// wrapper. Host stubs are only what plugin.js provides before the component stage.
test('every manifest module loads in bundle order without load-time errors', async t => {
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
    try { h.load(path); } catch (error) { failures.push(`${path}: ${error?.message ?? error}`); }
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

/**
 * How the production bundle spells a module (Services/ClientScriptBundle.cs EscapeAboveLatin1):
 * each UTF-16 code unit above U+00FF as a \uXXXX escape, so browsers keep its source at one byte
 * per character.
 * @param {string} source The module's source.
 * @returns {string}
 */
const escapeAboveLatin1 = source => source.replace(/[\u0100-\uffff]/g, unit => `\\u${unit.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`);

/**
 * Reads \uXXXX escapes of code units above U+00FF back as the characters, for text babel keeps as
 * spelled (regular expression patterns, directives). An escape after an escaped backslash counts;
 * one after a lone backslash is not an escape and is left alone.
 * @param {string} text
 * @returns {string}
 */
const readEscapes = text => text.replace(/(?<!\\)((?:\\\\)*)\\u([0-9A-Fa-f]{4})/g,
  (match, backslashes, hex) => (parseInt(hex, 16) > 0xff ? backslashes + String.fromCharCode(parseInt(hex, 16)) : match));

const SPELLING_KEYS = new Set(['start', 'end', 'loc', 'range', 'extra', 'leadingComments', 'trailingComments', 'innerComments']);

/**
 * A module's syntax tree without positions, comments or spellings: what the program does. Strings
 * and names count by value, a template's raw text only where a tag can read it (a tagged
 * template's quasi), and regular expression patterns and directives with escapes read back.
 * @param {unknown} node A babel node, array or value.
 * @param {boolean} [rawVisible] Whether this is a tagged template's quasi.
 * @returns {unknown}
 */
function meaning(node, rawVisible = false) {
  if (Array.isArray(node)) return node.map(child => meaning(child, rawVisible));
  if (!node || typeof node !== 'object') return node;
  const out = {};
  for (const [key, value] of Object.entries(node)) {
    if (SPELLING_KEYS.has(key)) continue;
    if (node.type === 'TemplateElement' && key === 'value') out.value = rawVisible ? value : { cooked: value.cooked };
    else if ((node.type === 'RegExpLiteral' && key === 'pattern') || (node.type === 'DirectiveLiteral' && key === 'value')) out[key] = readEscapes(value);
    else out[key] = meaning(value, (node.type === 'TaggedTemplateExpression' && key === 'quasi') || (node.type === 'TemplateLiteral' && key === 'quasis' && rawVisible));
  }
  return out;
}

/**
 * Where escaping changes what a module does, or null when it means the same program.
 * @param {string} source The module's source.
 * @returns {string|null}
 */
function escapedDifference(source) {
  const served = escapeAboveLatin1(source);
  if (served === source) return null;
  if (/[^\x00-\xff]/.test(served)) return 'still holds a character above U+00FF';
  if (served.split('\n').length !== source.split('\n').length) return 'has a different line count';
  try { new vm.Script(served); } catch (error) { return `does not compile: ${error.message}`; }
  const before = JSON.stringify(meaning(parse(source, { sourceType: 'script' }).program));
  const after = JSON.stringify(meaning(parse(served, { sourceType: 'script' }).program));
  if (before === after) return null;
  let at = 0;
  while (before[at] === after[at]) at++;
  return `means something else near ${before.slice(Math.max(0, at - 60), at + 60)}`;
}

test('the escaping check notices an escape that would change a program', () => {
  assert.equal(escapedDifference("(function () { /* — */ return ['🪼 —', `→ ${1}`, /коммент|解説/i, x => x]; })();"), null);
  // A tag can read a template's raw text, and a backslash before the character would escape the escape.
  assert.match(escapedDifference('(function () { return String.raw`—`; })();'), /means something else/);
  assert.match(escapedDifference("(function () { return '\\—'; })();"), /means something else/);
});

// The bundle writes every character above U+00FF as a \u escape. A text scan in
// ClientScriptBundle.cs refuses the cases it can see (a character after a backslash,
// white space, astral identifier characters); this parses every module to prove the rest:
// no such character in a tagged template, and the same program afterwards.
test('every manifest module means the same program with characters above U+00FF written as \\u escapes', () => {
  const problems = manifestFiles().map(path => [path, escapedDifference(readFileSync(resolve(jsRoot, path), 'utf8'))]).filter(([, problem]) => problem);
  assert.deepEqual(problems, []);
});
