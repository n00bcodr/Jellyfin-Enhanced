// Tests that wait for time instead of for what they are about. They pass on a quiet machine and fail on a busy one, in
// somebody else's branch. After oxlint-plugin-t3code's no-real-time-wait-in-tests,
// no-wall-clock-in-tests and no-test-timeout-or-unreasoned-skip (T3 Code, MIT), for our runners and for C#.
//
//   W1-sleep    a wait of some milliseconds: page.waitForTimeout, `new Promise(r => setTimeout(r, n))`, node:timers/promises,
//               Thread.Sleep, Task.Delay without a clock of the test's own.
//   W2-measure  a duration measured on the real clock: Date.now()/performance.now() taken from or compared with an earlier
//               reading, Stopwatch and what is compared with its Elapsed, one DateTime.UtcNow less another.
//   W3-limit    a limit of its own that a busy machine reaches: `timeout:` below the 30 s hang guard, test.slow(), a
//               per-test timeout, `.WaitAsync(TimeSpan…)` instead of Until.Hang, [Fact(Timeout = …)].
//   W4-skip     .only at all; .skip, .fixme, .todo, `skip:`, `todo:` that do not say why.
//
// tests/frontend/ runs on a virtual clock (helpers/runtime/clock.mjs), where a wait costs nothing and cannot race: there
// only W3, W4 and what goes around that clock (`real.`) count. Benchmarks (*Benchmark.cs) measure on purpose. A promise
// that an animation frame resolves is no wait for time: after two frames the page is laid out and its observers have run.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { argumentsAt, codeOf, lineAt, membersOf } from './csharp.mjs';
import { assignedValues, calleeName, findProperty, lastName, lineOf, nodesOf, propertyName, receiverOf, repoRoot, resolve, rootIdentifier, scopeName, snippet, ts, unwrap, walk } from './lib.mjs';

const JS = /\.(mjs|cjs|js)$/, VIRTUAL = /^tests\/frontend\//;
/** Runners and servers, not tests: they are what keeps the time. (Of the tests that lie beside them only W4 counts: they try the clock itself.) */
const MACHINERY = /^tests\/(all\.mjs|runner\/|browser\/(runner\/|run\.cjs|server\.cjs|playwright\.config\.cjs|helpers\/fast-forward\.cjs)|client-build\/run\.mjs|backend\/Runner\/|backend\/Support\/|frontend\/(pool|helpers\/runtime|guards)\/|frontend\/run\.mjs)/;
const HANG = 30_000;
const FOLDERS = ['tests', 'tools/ClientContracts'];

/** C# calls that give up after the time they are handed, and the clock as a test reads it. */
const LIMITED = 'WaitAsync|WaitAll|WaitAny|WaitOne|WaitForExit|SignalAndWait|Wait|Join|SpinUntil|CancelAfter|TryTake|TryEnter';
const NOW = String.raw`DateTime(?:Offset)?\.(?:Utc)?Now|Environment\.TickCount(?:64)?`;

/** Only files that hold one of these words are parsed. */
const MAY = {
  virtual: /\.(only|skip|fixme|todo)\b|\b(only|skip|todo|timeout)\s*:|[{,]\s*(skip|todo|timeout)\s*[,}]|\breal\./,
  real: /setTimeout|setInterval|waitForTimeout|timers\/promises|\.now\s*\(|\.(only|skip|fixme|todo|slow)\b|\b(only|skip|todo|timeout)\s*:|[{,]\s*(skip|todo|timeout)\s*[,}]/,
  cs: new RegExp(String.raw`Thread\.Sleep|Task\.Delay|Stopwatch|\.Elapsed|\b(${LIMITED})\s*\(|CancellationTokenSource\s*\(|\b(Skip|Timeout)\s*=|=\s*(${NOW})\s*;`),
};

/** Every test source: repo-relative path → text. */
export function testSources() {
  const out = {};
  FOLDERS.forEach(function walkFolder(folder) {
    for (const entry of readdirSync(join(repoRoot, folder), { withFileTypes: true })) {
      const path = `${folder}/${entry.name}`;
      if (entry.isDirectory()) { if (!/^(node_modules|bin|obj|artifacts)$/.test(entry.name)) walkFolder(path); }
      else if (JS.test(path) || path.endsWith('.cs')) out[path] = readFileSync(join(repoRoot, path), 'utf8');
    }
  });
  return out;
}

const violation = (rule, node) => ({ rule, file: node.getSourceFile().fileName, key: `${rule} ${scopeName(node)}`, line: lineOf(node), text: snippet(node, 90) });

// ---------------------------------------------------------------------------------------------------------
// JavaScript

const number = node => {
  const e = node && unwrap(node);
  if (!e) return null;
  if (ts.isNumericLiteral(e)) return Number(e.text.replaceAll('_', ''));
  if (ts.isBinaryExpression(e)) {
    const [a, b] = [number(e.left), number(e.right)];
    if (a === null || b === null) return null;
    return { [ts.SyntaxKind.AsteriskToken]: a * b, [ts.SyntaxKind.PlusToken]: a + b, [ts.SyntaxKind.MinusToken]: a - b, [ts.SyntaxKind.SlashToken]: a / b }[e.operatorToken.kind] ?? null;
  }
  if (ts.isIdentifier(e)) { const decl = resolve(e)?.decl; return decl && ts.isVariableDeclaration(decl) && decl.initializer && !ts.isIdentifier(unwrap(decl.initializer)) ? number(decl.initializer) : null; }
  return null;
};

const TIMERS = new Set(['setTimeout', 'setInterval']);
const isPromise = node => ts.isNewExpression(node) && lastName(node.expression) === 'Promise' && node.arguments?.length === 1;

/** Does a timer make this `new Promise(…)` come true? */
function isTimed(promise) {
  const executor = unwrap(promise.arguments[0]);
  if (ts.isIdentifier(executor)) return TIMERS.has(executor.text);
  let found = false;
  walk(executor, n => {
    if (n !== executor && isPromise(n)) return false;
    if (ts.isCallExpression(n) && TIMERS.has(calleeName(n)) && (number(n.arguments[1]) ?? 1) > 0) found = true;
    return undefined;
  });
  return found;
}

/** Names of node:timers/promises that wait, as this file calls them, and whether it takes the module whole. */
function promiseTimers(sf) {
  const names = new Set(), wholes = new Set();
  for (const st of nodesOf(sf, ts.SyntaxKind.ImportDeclaration)) {
    if (!/^(node:)?timers\/promises$/.test(st.moduleSpecifier.text)) continue;
    const bound = st.importClause?.namedBindings;
    if (st.importClause?.name) wholes.add(st.importClause.name.text);
    if (bound && ts.isNamespaceImport(bound)) wholes.add(bound.name.text);
    else for (const e of bound?.elements ?? []) if (['setTimeout', 'setInterval', 'scheduler'].includes((e.propertyName ?? e.name).text)) names.add(e.name.text);
  }
  for (const d of nodesOf(sf, ts.SyntaxKind.VariableDeclaration)) {
    if (!d.initializer || !/^require\(['"](node:)?timers\/promises['"]\)$/.test(d.initializer.getText())) continue;
    if (ts.isIdentifier(d.name)) wholes.add(d.name.text);
    else for (const e of d.name.elements) if (['setTimeout', 'setInterval', 'scheduler'].includes((e.propertyName ?? e.name).getText())) names.add(e.name.getText());
  }
  return call => names.has(rootIdentifier(call.expression)?.text) || (wholes.has(rootIdentifier(call.expression)?.text) && ['setTimeout', 'setInterval', 'wait'].includes(calleeName(call)));
}

const declared = node => { const e = unwrap(node), decl = e && ts.isIdentifier(e) && resolve(e)?.decl; return decl && ts.isVariableDeclaration(decl) && decl.initializer ? decl : null; };
/** What a name of the file stands for at first. */
const valueOf = node => { const decl = declared(node); return decl && unwrap(decl.initializer); };
/** `Date.now()`, `performance.now()`, `real.now()`, or a `now()` of the file's own; under the virtual clock only `real.now()`. */
const isReading = (node, virtual) => {
  const e = unwrap(node);
  if (!ts.isCallExpression(e) || calleeName(e) !== 'now' || e.arguments.length) return false;
  const of = receiverOf(e);
  return virtual ? lastName(of) === 'real' : !of || /(^|\.)(Date|performance|real)$/.test(of.getText());
};
/** A name that holds such a reading: `const from = Date.now()`. */
const isKept = (node, virtual) => { const value = valueOf(node); return Boolean(value) && isReading(value, virtual); };
const COMPARING = new Set([ts.SyntaxKind.MinusToken, ts.SyntaxKind.LessThanToken, ts.SyntaxKind.LessThanEqualsToken, ts.SyntaxKind.GreaterThanToken, ts.SyntaxKind.GreaterThanEqualsToken]);
/** A reading less something else, or compared with it; `Date.now() - DAY` is a date, not a measurement. */
const isMeasured = ({ left, right, operatorToken }, virtual) => COMPARING.has(operatorToken.kind)
  && (isReading(left, virtual) ? number(right) === null : isReading(right, virtual) ? number(left) === null : isKept(left, virtual) && isKept(right, virtual));

const TESTS = new Set(['test', 'it', 'describe', 'suite']);
const isTestCall = call => { const root = rootIdentifier(call.expression)?.text; return TESTS.has(root) || (root === 't' && ['test', 'skip', 'todo'].includes(calleeName(call))); };
const LEADS_TO = new Set([ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.PlusToken]);
/** Is it said why: a text, or a condition that ends in one (`!there && 'the menu is not there'`)? What a condition compares with (`name !== 'chromium'`) is no reason. */
function saysWhy(node, within = []) {
  const e = node && unwrap(node);
  if (!e) return false;
  if (ts.isStringLiteralLike(e)) return e.text.trim().length > 3;
  if (ts.isIdentifier(e)) {   // what is ever put into it is a reason, or false
    const name = resolve(e), values = name && ts.isVariableDeclaration(name.decl) && !within.includes(name.decl) ? [name.decl.initializer, ...assignedValues(name)].filter(v => v && !isFalse(v)) : [];
    return values.length > 0 && values.every(v => saysWhy(v, [...within, name.decl]));
  }
  if (ts.isBinaryExpression(e)) return LEADS_TO.has(e.operatorToken.kind) && (saysWhy(e.right, within) || (e.operatorToken.kind === ts.SyntaxKind.PlusToken && saysWhy(e.left, within)));
  if (ts.isConditionalExpression(e)) return saysWhy(e.whenTrue, within) || saysWhy(e.whenFalse, within);
  return ts.isTemplateExpression(e);
}
/** `false`, or a name that is never anything else. */
const isFalse = node => { const decl = declared(node); return (decl && decl.parent.flags & ts.NodeFlags.Const ? unwrap(decl.initializer) : unwrap(node)).kind === ts.SyntaxKind.FalseKeyword; };

function skipsOrFocuses(call) {
  if (!isTestCall(call)) return false;
  const name = calleeName(call), args = call.arguments;
  if (name === 'only') return true;
  // A test's options: test('name', { skip: 'why' }, fn).
  const options = args.map(a => unwrap(a)).find(a => ts.isObjectLiteralExpression(a));
  if (options && findProperty(options, 'only')) return true;
  for (const key of ['skip', 'todo']) {
    const p = findProperty(options, key);
    const value = p && (ts.isShorthandPropertyAssignment(p) ? p.name : ts.isPropertyAssignment(p) ? p.initializer : null);
    if (p && !(value && (isFalse(value) || saysWhy(value)))) return true;
  }
  if (!['skip', 'fixme', 'todo'].includes(name)) return false;
  return !saysWhy(args.at(-1));                                  // test.skip('title', fn) says what is skipped, not why
}

const isLimit = (node, virtual) => {
  if ((ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) && propertyName(node) === 'timeout') {
    const ms = number(node.initializer ?? node.name);
    if (ms === null || ms === 0) return false;
    const call = node.parent.parent, own = ts.isCallExpression(call) && isTestCall(call);
    return own || (!virtual && ms < HANG);
  }
  return ts.isCallExpression(node) && ['slow', 'setTimeout'].includes(calleeName(node)) && isTestCall(node) && (calleeName(node) === 'slow' || (number(node.arguments[0]) ?? HANG) < HANG);
};

function scanScript(sf, out) {
  const virtual = VIRTUAL.test(sf.fileName);
  const timed = virtual ? () => false : promiseTimers(sf);
  for (const node of nodesOf(sf, ts.SyntaxKind.NewExpression, ts.SyntaxKind.CallExpression, ts.SyntaxKind.BinaryExpression, ts.SyntaxKind.PropertyAssignment, ts.SyntaxKind.ShorthandPropertyAssignment)) {
    if (isPromise(node)) {
      if (!virtual && isTimed(node)) out.push(violation('W1-sleep', node));
    } else if (ts.isBinaryExpression(node)) {
      if (isMeasured(node, virtual)) out.push(violation('W2-measure', node));
    } else if (ts.isCallExpression(node)) {
      if (calleeName(node) === 'waitForTimeout' || timed(node) || (virtual && calleeName(node) === 'setTimeout' && lastName(receiverOf(node)) === 'real')) out.push(violation('W1-sleep', node));
      if (skipsOrFocuses(node)) out.push(violation('W4-skip', node));
      if (isLimit(node, virtual)) out.push(violation('W3-limit', node));
    } else if (isLimit(node, virtual)) out.push(violation('W3-limit', node));
  }
}

// ---------------------------------------------------------------------------------------------------------
// C#

const CALLS = new RegExp(String.raw`\b(Thread\.Sleep|Task\.Delay|${LIMITED}|new\s+CancellationTokenSource)\s*\(`, 'g');
const OF_TIME = /^(TimeSpan\.From\w+\(|new TimeSpan\(|[\d_]+$)/;
/** The test's own clock, handed to the wait: `clock`, `gate.Clock`, `_clock`. */
const OWN_CLOCK = /(^|\.)\w*clock$/i;
const KEPT = new RegExp(String.raw`\b(\w+)\s*=\s*(?:${NOW})\s*;`, 'g');
const LESS = new RegExp(String.raw`(?<![\w.])(${NOW}|\w+)\s*-\s*(${NOW}|\w+)(?![\w(]|\.\w)`, 'g');

function scanCsharp(file, text, out) {
  const code = codeOf(text), member = membersOf(code);
  const add = (rule, at, end) => out.push({ rule, file, key: `${rule} ${member(at)}`, line: lineAt(text, at), text: text.slice(at, end).replace(/\s+/g, ' ').slice(0, 90) });
  for (const m of code.matchAll(CALLS)) {
    const name = m[1], args = argumentsAt(code, m.index + m[0].length - 1);
    if (!args) continue;
    const end = m.index + m[0].length + args.join(', ').length + 1;
    if (name === 'Thread.Sleep' || name === 'Task.Delay') {
      if (/Infinite/.test(args[0]) || args.some(a => OWN_CLOCK.test(a))) continue;
      add('W1-sleep', m.index, end);
    } else if (!args.some(a => OWN_CLOCK.test(a)) && args.some(a => OF_TIME.test(a) && !/^(0|1)$|\(0\)/.test(a))) add('W3-limit', m.index, end);
  }
  const kept = new Set([...code.matchAll(KEPT)].map(m => m[1])), isNow = side => kept.has(side) || /[.]/.test(side);
  for (const m of code.matchAll(LESS)) if (isNow(m[1]) && isNow(m[2])) add('W2-measure', m.index, m.index + m[0].length);
  for (const m of code.matchAll(/\bStopwatch\.(StartNew|GetTimestamp|GetElapsedTime)\b|\bnew\s+Stopwatch\b/g)) add('W2-measure', m.index, m.index + m[0].length);
  for (const m of code.matchAll(/[\w.]*\.Elapsed(?:Milliseconds|Ticks)?\b[\w.]*\s*[<>]=?|(?<!=)[<>]=?\s+[^;,<>={}]*\.Elapsed(?:Milliseconds|Ticks)?\b/g)) add('W2-measure', m.index, m.index + m[0].length);
  for (const m of code.matchAll(/\[\s*(?:Fact|Theory|InlineData)\s*\(/g)) {
    for (const a of argumentsAt(text, m.index + m[0].length - 1) ?? []) {
      if (/^Timeout\s*=/.test(a)) add('W3-limit', m.index, m.index + 60);
      if (/^Skip\s*=\s*(""|null)/.test(a)) add('W4-skip', m.index, m.index + 60);
    }
  }
}

/** @param {Record<string, string>} sources repo-relative path → text */
export function scanWaits(sources) {
  const out = [];
  for (const [file, text] of Object.entries(sources)) {
    const machinery = MACHINERY.test(file);
    if ((machinery && !file.endsWith('.test.mjs')) || file.endsWith('Benchmark.cs')) continue;
    if (file.endsWith('.cs')) { if (MAY.cs.test(text)) scanCsharp(file, text, out); } else if (MAY[VIRTUAL.test(file) ? 'virtual' : 'real'].test(text)) {
      const found = [];
      scanScript(ts.createSourceFile(file, text, { languageVersion: ts.ScriptTarget.Latest, jsDocParsingMode: ts.JSDocParsingMode.ParseNone }, true, ts.ScriptKind.JS), found);
      out.push(...(machinery ? found.filter(v => v.rule === 'W4-skip') : found));
    }
  }
  return out.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}
