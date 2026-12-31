// The copies for browsers that cannot read today's JavaScript (scripts/old-scripts.mjs) are ES5, and mean what the scripts mean. What the compiler, or a browser that has none of it, would get wrong is run here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import { isOldCopy, oldPattern, sourceOf, toOldScript } from '../../scripts/old-scripts.mjs';

const plugin = join(import.meta.dirname, '../../Jellyfin.Plugin.JellyfinEnhanced');
/** What a script leaves in `out`, as it is and as an old copy, in a browser that has `missing` of today's not. */
const meaning = async (source, missing = {}) => { const run = code => { const box = { out: null, console, ...missing }; vm.runInNewContext(`${code}`, box); return JSON.parse(JSON.stringify(box.out ?? null)); }; return [run(source), run(await toOldScript(source, 'a.js'))]; };
const same = async (source, expected, missing) => { const [now, old] = await meaning(source, missing); assert.deepEqual(now, expected, 'as it is'); assert.deepEqual(old, expected, 'the old copy'); };

test('what a class of its own takes from the browser stays what it was', () => same(`
  class Refused extends Error { constructor(why, code) { super(why); this.code = code; this.name = 'Refused'; } get said() { return this.name + this.code; } }
  class Known extends Set { constructor(all) { super(all); this.asked = 0; } has(one) { this.asked++; return super.has(one); } }
  const refused = new Refused('no', 403), known = new Known(['a', 'b']);
  known.add('c');
  out = [refused instanceof Refused, refused instanceof Error, refused.message, refused.said, String(refused), known instanceof Known, known.has('c'), known.size, known.asked, [...known]];`,
[true, true, 'no', 'Refused403', 'Refused: no', true, true, 3, 1, ['a', 'b', 'c']]));

test('a property with a name from elsewhere is a property, whatever the name', () => same(`
  const key = '__proto__', made = { a: 1, [key]: { admin: true }, b: 2, ['c' + 1]: 3 }, said = { [{ toString: () => key }]: { admin: true } };
  out = [made.admin === undefined, said.admin === undefined, Object.keys(made), Object.getPrototypeOf(made) === Object.prototype, { ...made }.admin === undefined];`,
[true, true, ['a', '__proto__', 'b', 'c1'], true, true]));

test('a computed name beside a method, which the compiler would let set what the object inherits from, stops the build', async () => {
  for (const source of ['const k = "__proto__"; out = { [k]: 1, a() {} };', 'const k = "a"; out = { [k]: 1, get b() { return 1; } };', 'const k = "a"; out = { [k]() {} };']) await assert.rejects(toOldScript(source, 'a.js'), /a computed name beside/, source);
});

test('optional calls, defaults, spread, destructuring, loops and waiting', () => same(`
  const log = [], a = { b() { return this === a; }, none: null, zero: 0 };
  log.push(a?.b?.(), a.none?.x.y.z, a.zero ?? 5, a.none ?? 6, a.missing?.[log.push('never')]);
  a.none ??= 7; a.zero ||= 8;
  const f = (x = log.length, { y = 2, ...rest } = {}, ...more) => [x, y, Object.keys(rest), more.length];
  log.push(f(undefined, { z: 1 }, 1, 2), Math.max(...new Set([1, 9, 3])), [..."a😀"].length, a.none, a.zero);
  const each = []; for (const i of [1, 2, 3]) { if (i === 2) continue; each.push(() => i); } log.push(each.map(one => one()));
  function* count() { try { yield 1; yield 2; } finally { log.push('closed'); } } for (const one of count()) { log.push(one); break; }
  log.push(\`a\${1 + 1}b\`, 2 ** 10, new Map([['k', 1]]).get('k'));
  try { null.x; } catch { log.push('caught'); }
  out = log;`,
[true, null, 0, 6, null, [5, 2, ['z'], 2], 9, 2, 7, 8, [1, 3], 1, 'closed', 'a2b', 1024, 1, 'caught']));

test('waiting: await, for await, and a finally that runs once', async () => {
  const source = 'out = (async () => { const log = []; const later = async x => { await null; if (x > 2) throw new Error("no"); return x; }; for (const x of [1, 2, 3]) try { log.push(await later(x)); } catch (error) { log.push(error.message); } finally { log.push("f"); } return log; })();';
  const run = async code => { const box = {}; vm.runInNewContext(`${code}`, box); return JSON.stringify(await box.out); };
  assert.equal(await run(await toOldScript(source, 'a.js')), await run(source));
});

test("what the browser has not is there in the script's own hands, and nowhere else", async () => {
  const source = `const real = { seen: 1 }, warned = new Proxy(real, { get: (from, key) => key in from ? from[key] : 'none' });
    let times = 0; const sizes = new ResizeObserver(entries => { times += entries.length; }), box = { clientWidth: 5, clientHeight: 5 };
    sizes.observe(box); sizes.observe(box); run(); run(); box.clientWidth = 6; resize(); sizes.unobserve(box); box.clientWidth = 7; resize?.();
    out = [warned.seen, warned.other === undefined ? 'plain' : warned.other, new PointerEvent('pointerdown').type, times];`;
  const queue = []; let heard = null;
  const missing = { Event: class { constructor(type) { this.type = type; } }, setTimeout: call => queue.push(call), run: () => queue.splice(0).forEach(call => call()), resize: () => heard?.(), addEventListener: (_, call) => { heard = call; }, removeEventListener: () => { heard = null; } };
  const box = { out: null, ...missing };
  // (Jellyfin's own stand-in for a Proxy knows only what was there at the start.)
  vm.runInNewContext(`Proxy = function () { throw new Error('not native'); }; ${await toOldScript(source, 'a.js')}`, box);
  assert.deepEqual([...box.out], [1, 'plain', 'pointerdown', 2]);
  assert.equal(typeof box.ResizeObserver, 'undefined');
  const own = { out: null };
  vm.runInNewContext(`${await toOldScript('const real = {}, one = new Proxy(real, { get: () => 5 }); out = one.any;', 'a.js')}`, own);
  assert.equal(own.out, 5, "the browser's own where it has one");
});

test('a pattern without the flags u and s matches the same characters, each there is', () => {
  for (const [set, flags] of [['[\\p{L}\\p{N}]', 'u'], ['\\P{L}', 'u'], ['[^\\p{L}\\p{M}\\d]', 'gu'], ['[\\u{1F1E6}-\\u{1F1FF}]', 'u'], ['\\p{Script=Han}', 'u']]) {
    const now = new RegExp(`^${set}$`, 'u'), text = oldPattern(`/^${set}$/${flags}`);
    assert.doesNotMatch(text, /\/[a-z]*[us][a-z]*$/);
    const old = new RegExp(text.slice(1, text.lastIndexOf('/')));
    let other = 0;
    for (let code = 0; code <= 0x10ffff; code++) if (code < 0xd800 || code > 0xdfff) { const one = String.fromCodePoint(code); if (now.test(one) !== old.test(one)) other++; }
    assert.equal(other, 0, set);
  }
  assert.equal(oldPattern('/a.b[.]\\./s'), '/a[^]b[.]\\./');
  for (const plain of ['/a.b/gi', '/^\\d+\\.\\s+(.*)$/gm', '/us.v/', '/(?!.*s)(?:u.)/']) assert.equal(oldPattern(plain), null, 'one that every browser reads stays as it is');
});

test('a pattern that there is no older word for stops the build, and is not sent', () => {
  for (const one of ['/(?<=a)b/', '/(?<!a)b/', '/(?<year>\\d+)/', '/\\p{L}/iu', '/a.b/u', '/\\u{1F600}/u', '/\\W/u', '/[\\p{L}--a]/v', '/a/d']) assert.throws(() => oldPattern(one), /no way to say/, one);
});

test('the old copies of scripts with something hard in them are ES5 in ASCII', async () => {
  const minified = readdirSync(join(plugin, 'min/js'), { recursive: true }).filter(path => path.endsWith('.js')).sort();
  // (Packing makes them all, and refuses one that is no ES5. Here: the loader, and the first script with each of these.)
  const some = ['old/js/plugin.js', ...[/\\p\{/, /extends Set\b/, /extends Error\b/, /new Proxy\b/, /new ResizeObserver\b/, /for await|async\*/, /\/[a-z]*s[a-z]*\.(?:exec|test)\(/].map(what => minified.find(path => what.test(readFileSync(join(plugin, 'min/js', path), 'utf8')))).filter(Boolean).map(path => `old/js/${path}`)];
  assert.ok(some.length >= 6, some.join());
  for (const path of new Set(some)) {
    assert.ok(isOldCopy(path));
    const text = `${await toOldScript(sourceOf(plugin, path), path)}`;
    assert.match(text, /^[\x00-\x7f]*$/, path);
    const file = ts.createSourceFile(path, text, ts.ScriptTarget.ES5, false, ts.ScriptKind.JS), newer = [];
    (function look(node) {
      if (ts.isArrowFunction(node) || ts.isClassLike(node) || ts.isTemplateLiteral(node) || ts.isSpreadElement(node) || ts.isAwaitExpression(node) || ts.isForOfStatement(node) || node.questionDotToken || node.asteriskToken
        || (ts.isVariableDeclarationList(node) && node.flags & ts.NodeFlags.BlockScoped) || (ts.isParameter(node) && (node.initializer || node.dotDotDotToken || !ts.isIdentifier(node.name)))
        || ts.isShorthandPropertyAssignment(node) || ts.isComputedPropertyName(node) || (ts.isRegularExpressionLiteral(node) && /\/[a-z]*[usydv][a-z]*$|\\p\{|\(\?<|\\u\{/.test(node.text))) newer.push(text.slice(node.pos, node.pos + 60));
      ts.forEachChild(node, look);
    })(file);
    assert.deepEqual(newer, [], path);
    assert.deepEqual(file.parseDiagnostics.map(({ messageText }) => messageText), [], path);
  }
});

test("the loader asks for old copies, and the others' own loader does not", () => {
  assert.match(readFileSync(join(plugin, 'old/js/plugin.js'), 'utf8'), /&old=1/);
  assert.doesNotMatch(readFileSync(join(plugin, 'min/js/plugin.js'), 'utf8'), /&old=1|oldEngine|olderWords/);
});
