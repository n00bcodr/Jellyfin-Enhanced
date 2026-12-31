// What the loader for browsers from before Chromium 80 lends them (client/src/bootstrap/loader/old-engine.ts), each tried in a page that
// lacks it, as it stands in the standard; and nothing is touched in a page that has it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const script = createRequire(import.meta.url)('esbuild').buildSync({
  absWorkingDir: fileURLToPath(new URL('../../../', import.meta.url)), bundle: true, write: false, format: 'iife', target: 'es2020', logLevel: 'silent', entryPoints: ['client/src/bootstrap/loader/old-engine.ts'],
}).outputFiles[0].text;

/** A page after `take` has taken away what the browser lacks, with the script run in it. */
function page(t, take = () => {}, html = '<div id="a"><b id="b"></b>text</div>') {
  const dom = new JSDOM(`<!DOCTYPE html><html><head></head><body>${html}</body></html>`, { runScripts: 'outside-only', url: 'http://jellyfin.test/web/' }), { window } = dom;
  t.after(() => window.close());
  window.CSS ??= { supports: () => true, registerProperty() {} };
  take(window);
  window.eval(script);
  const { document } = window;
  return { window, document, a: document.getElementById('a'), b: document.getElementById('b') };
}
const without = (...names) => window => { for (const name of names) { const [owner, what] = name.split('.'); for (const one of owner === 'Child' ? [window.Element, window.CharacterData] : [window[owner]]) { delete one.prototype[what]; assert.ok(!(what in one.prototype), name); } } };

/** The parts of a number as the page tells them, and as this Node knows them; a sign that only an amount has goes by `literal` there. */
const plain = parts => Array.from(parts, ({ type, value }) => [type, value]);
const known = (locale, value, options) => new Intl.NumberFormat(locale, options).formatToParts(value).reduce((all, { type, value: text }) => {
  const name = type === 'percentSign' ? 'literal' : type, last = all[all.length - 1];
  if (last?.[0] === name) last[1] += text; else all.push([name, text]);
  return all;
}, []);

test('a browser that has it all keeps its own', t => {
  let own;
  const names = window => [window.Element.prototype.before, window.Element.prototype.matches, window.Element.prototype.toggleAttribute, window.Document.prototype.querySelector, window.CSSStyleDeclaration.prototype.getPropertyValue, window.EventTarget.prototype.removeEventListener, window.EventTarget.prototype.addEventListener];
  const { window, document } = page(t, window => { own = names(window); });
  assert.deepEqual(names(window), own);
  assert.equal(document.querySelectorAll('style').length, 0);
});

test('before, after and replaceWith put things beside a node, a text as text', t => {
  const { a, b } = page(t, without('Child.before', 'Child.after', 'Child.replaceWith'));
  b.before('<i>', b.ownerDocument.createElement('u'));
  assert.equal(a.innerHTML, '&lt;i&gt;<u></u><b id="b"></b>text');
  a.lastChild.after('!', a.firstChild);
  assert.equal(a.innerHTML, '<u></u><b id="b"></b>text!&lt;i&gt;');
  // Among what moves is the neighbour, and the node itself.
  b.before(b.previousSibling, 'x');
  assert.equal(a.innerHTML, '<u></u>x<b id="b"></b>text!&lt;i&gt;');
  b.replaceWith('y', b);
  assert.equal(a.innerHTML, '<u></u>xy<b id="b"></b>text!&lt;i&gt;');
  b.replaceWith();
  b.replaceWith('nowhere');
  b.after('nowhere');
  assert.equal(a.innerHTML, '<u></u>xytext!&lt;i&gt;');
  a.firstChild.before(1, null);
  assert.equal(a.innerHTML, '1null<u></u>xytext!&lt;i&gt;');
});

test('isConnected, getRootNode, toggleAttribute, composedPath', t => {
  const { document, a, b, window } = page(t, window => {
    Object.defineProperty(window.Event.prototype, 'path', { get: window.Event.prototype.composedPath });
    without('Node.isConnected', 'Node.getRootNode', 'Element.toggleAttribute', 'Event.composedPath')(window);
  });
  assert.deepEqual([a.isConnected, a.lastChild.isConnected, document.isConnected, document.createElement('i').isConnected], [true, true, true, false]);
  assert.equal(b.getRootNode(), document);
  a.remove();
  assert.equal(b.isConnected, false);
  assert.equal(b.getRootNode(), a);
  assert.deepEqual([a.toggleAttribute('hidden'), a.hidden, a.toggleAttribute('hidden'), a.hidden, a.toggleAttribute('hidden', false), a.toggleAttribute('hidden', true), a.hidden], [true, true, false, false, false, true, true]);
  let path;
  document.body.append(a);
  a.addEventListener('je', event => { b.remove(); path = event.composedPath(); });
  b.dispatchEvent(new window.Event('je', { bubbles: true }));
  assert.ok([b, a, document.body, document.documentElement, document].every((one, i) => path[i] === one) && path.length === 6);
  assert.equal(page(t, without('Event.composedPath')).window.Event.prototype.composedPath, undefined, 'a browser that knows no path is not said to know one');
});

/** Before Chromium 55 (`options`) or 49: what a listener is told beside its event is left out, or is `capture`. */
const deaf = options => window => {
  const { addEventListener } = window.EventTarget.prototype;
  window.EventTarget.prototype.addEventListener = function (type, listener, more) { return addEventListener.call(this, type, listener, options ? !!(more && typeof more === 'object' ? more.capture : more) : !!more); };
};
for (const [name, options] of [['reads options but not these', true], ['takes every option for capture', false]]) test(`once, signal and capture in a browser that ${name}`, t => {
  const early = () => { heard.push('early'); }, { window, a, b } = page(t, window => { deaf(options)(window); window.document.getElementById('a').addEventListener('je', early, { passive: true }); }), heard = [], say = what => () => { heard.push(what); }, press = () => { heard.length = 0; b.dispatchEvent(new window.Event('je', { bubbles: true })); return heard.join(); };
  const once = say('once'), until = new window.AbortController(), over = new window.AbortController();
  over.abort();
  a.removeEventListener('je', early, { passive: true });
  a.addEventListener('je', say('bubble'), { passive: true });
  a.addEventListener('je', say('capture'), { capture: true });
  b.addEventListener('je', once, { once: true });
  b.addEventListener('je', once, { once: true });
  b.addEventListener('je', say('until'), { signal: until.signal });
  b.addEventListener('je', say('never'), { signal: over.signal });
  b.addEventListener('je', { handleEvent() { heard.push(this.word); }, word: 'object' }, { once: true });
  b.addEventListener('je', null, { once: true });
  assert.equal(press(), 'capture,once,until,object,bubble');
  assert.equal(press(), 'capture,until,bubble');
  until.abort();
  assert.equal(press(), 'capture,bubble');
  // Taken away before it heard anything, by the listener itself; one that is told otherwise stays.
  b.addEventListener('je', once, { once: true });
  b.removeEventListener('je', once, true);
  b.removeEventListener('je', once);
  const both = say('both');
  b.addEventListener('je', both, { once: true, signal: until.signal });
  b.addEventListener('je', both);
  b.removeEventListener('je', both);
  assert.equal(press(), 'capture,bubble');
  // Without anything to stand on, a listener of the window.
  window.eval('var seen = 0; addEventListener("je-window", function () { seen++; }, { once: true });');
  for (let i = 0; i < 2; i++) window.dispatchEvent(new window.Event('je-window'));
  assert.equal(window.eval('seen'), 1);
});

test('nothing is left at a signal by a listener that has gone, and a later one of the same is not taken away with it', t => {
  const { window, b } = page(t, deaf(true)), heard = [], press = () => { heard.length = 0; b.dispatchEvent(new window.Event('je')); return heard.join(); };
  const counted = () => { const until = new window.AbortController(), { signal } = until, on = new Set(), { addEventListener, removeEventListener } = signal;
    signal.addEventListener = function (type, call) { on.add(call); addEventListener.call(this, type, call); };
    signal.removeEventListener = function (type, call) { on.delete(call); removeEventListener.call(this, type, call); };
    return { until, signal, on }; };
  const say = () => { heard.push('je'); }, { until, signal, on } = counted();
  b.addEventListener('je', say, { once: true, signal });
  assert.deepEqual([on.size, press(), on.size], [1, 'je', 0]);
  b.addEventListener('je', say, { signal });
  b.removeEventListener('je', say);
  assert.deepEqual([on.size, press()], [0, '']);
  b.addEventListener('je', say);
  until.abort();
  assert.equal(press(), 'je');
  // One that is there is not there twice.
  b.addEventListener('je', say, { signal: counted().signal });
  assert.equal(press(), 'je');
});

test('a browser that hears once by itself keeps doing so, also where JE is told of no AbortController', t => {
  const { window, b } = page(t, window => { delete window.AbortController; const { addEventListener } = window.EventTarget.prototype;
    window.EventTarget.prototype.addEventListener = function (type, listener, more) { return addEventListener.call(this, type, listener, typeof more === 'object' && more ? { capture: more.capture } : more); }; });
  let times = 0;
  b.addEventListener('je', () => { times++; }, { once: true });
  for (let i = 0; i < 2; i++) b.dispatchEvent(new window.Event('je'));
  assert.equal(times, 1);
});

test('a name in a selector is escaped to the letter of the standard: nothing in it ends the selector', t => {
  const { window } = page(t, window => { window.CSS = { supports: () => true, registerProperty() {} }; });
  const cases = { 'plain-Name_1': 'plain-Name_1', '1a': '\\31 a', '-1': '-\\31 ', '-': '\\-', '--': '--', 'a"]b': 'a\\"\\]b', 'a b,*': 'a\\ b\\,\\*', 'é€': 'é€', '\0': '\ufffd', '\x01\x7f': '\\1 \\7f ', 'a\\': 'a\\\\' };
  for (const [name, expected] of Object.entries(cases)) assert.equal(window.CSS.escape(name), expected, JSON.stringify(name));
  assert.equal(window.CSS.escape(12), '\\31 2');
});

/** A browser that refuses such a selector. */
const refuses = part => window => { for (const owner of [window.Document.prototype, window.Element.prototype]) for (const name of ['querySelector', 'querySelectorAll', 'matches']) {
  const own = owner[name];
  if (own) owner[name] = function (selector) { if (part.test(selector)) throw new window.DOMException(`${selector} is not a valid selector`, 'SyntaxError'); return own.call(this, selector); };
} };
test('an attribute in any letters, and the focus somewhere within', t => {
  const { document, a, window } = page(t, window => { refuses(/ i\]/)(window); refuses(/:focus-within/)(window); }, '<div id="a" class="card"><a data-plugin-pages href="#/X"></a><a id="b" data-plugin-pages href="#/JELLYFINENHANCED/CalendarPage"></a><a href="#/JellyfinEnhanced/CalendarPage"></a></div><input id="i">');
  const find = 'a[data-plugin-pages][href$="/JellyfinEnhanced/CalendarPage" i]';
  assert.equal(document.querySelector(find).id, 'b');
  assert.equal(a.querySelector(find).id, 'b');
  assert.equal(document.querySelector('[href$="/none" i]'), null);
  assert.equal(document.querySelector('#a'), a);
  assert.throws(() => document.querySelector('a['), window.DOMException);
  // What this cannot say is the browser's to refuse, and is no other element's.
  for (const more of [`${find} b`, `#none, ${find}`, `:not([href="/x" i])`, `[title='[a="b" i]']:hover [a="b" i]`]) assert.throws(() => document.querySelector(more), window.DOMException, more);
  assert.equal(a.matches(':focus-within'), false);
  a.querySelector('#b').focus();
  assert.deepEqual([':hover, :focus-within', '.card:focus-within', '.other:focus-within', '.card'].map(one => a.matches(one)), [true, true, false, true]);
  assert.throws(() => a.matches(':not(.x, :focus-within)'), window.DOMException);
  assert.throws(() => a.matches('[title=":focus-within"]'), window.DOMException);
  document.getElementById('i').focus();
  assert.equal(a.matches(':hover, :focus-within'), false);
});

test("a style's empty value is a text, the page's scroller is the body, and each box has margins of its own", t => {
  const { document, window } = page(t, window => {
    const { getPropertyValue } = window.CSSStyleDeclaration.prototype;
    window.CSSStyleDeclaration.prototype.getPropertyValue = function (name) { return getPropertyValue.call(this, name) || null; };
    delete window.Document.prototype.scrollingElement;
    delete window.HTMLInputElement.prototype.reportValidity;
    window.CSS = { supports: () => true };
  }, '<input id="a" required>');
  assert.equal(document.body.style.getPropertyValue('--x'), '');
  document.body.style.setProperty('--x', '1');
  assert.equal(document.body.style.getPropertyValue('--x'), '1');
  assert.equal(document.scrollingElement, document.body);
  assert.equal(document.getElementById('a').reportValidity(), false);
  assert.match(document.querySelector('style').textContent, /^\*,::before,::after\{--je-top:initial;--je-gap-top:initial;/);
  assert.ok(window.CSS.escape);
});

test('a place to scroll to in words, everything in a store, and when something was', async t => {
  const went = [];
  const { window, a } = page(t, window => {
    delete window.CSSStyleDeclaration.prototype.scrollBehavior;
    window.scrollTo = (...at) => { went.push(at); };
    window.scrollBy = (...by) => { went.push(['by', ...by]); };
    window.Element.prototype.scrollIntoView = function (top) { went.push(['into', top]); };
    window.IDBObjectStore = function () {};
    window.IDBObjectStore.prototype.openCursor = function () {
      const request = { result: null }, left = [['a', 1], ['b', 2]], step = () => { const next = left.shift(); request.result = next ? { primaryKey: next[0], value: next[1], continue: () => setTimeout(step) } : null; request.onsuccess(); };
      setTimeout(step);
      return request;
    };
    window.eval('delete Intl.RelativeTimeFormat; delete Intl.NumberFormat.prototype.formatToParts;');
  });
  window.scrollTo({ top: 5 });
  window.scrollTo(1, 2);
  window.scrollTo(null, 4);
  a.scrollTo(null, 3);
  assert.equal(a.scrollTop, 3);
  window.scrollBy({ left: 3, behavior: 'smooth' });
  a.scrollIntoView({ block: 'end' });
  a.scrollIntoView({ block: 'nearest' });
  a.scrollIntoView(null);
  assert.deepEqual(went, [[0, 5], [1, 2], [0, 4], ['by', 3, 0], ['into', false], ['into', true], ['into', true]]);
  a.scrollTo({ top: 7 });
  a.scrollBy({ top: 2, left: 4 });
  assert.deepEqual([a.scrollTop, a.scrollLeft], [9, 4]);
  const store = new window.IDBObjectStore(), read = request => new Promise(done => { request.onsuccess = ({ target }) => done([...target.result]); });
  assert.deepEqual([await read(store.getAll()), await read(store.getAllKeys()), await read(store.getAll(null, 1))], [[1, 2], ['a', 'b'], [1]]);
  assert.deepEqual(window.eval('new Intl.NumberFormat("de").formatToParts(12.5).map(function (part) { return part.type + part.value; }).join(" ")'), 'integer12 decimal, fraction5');
  for (const [locale, value, options] of [['de', -1234567.5], ['en', 1234.25], ['fr', 1234567.5], ['ar-EG', -1234.5], ['de', 0.125, { style: 'percent', minimumFractionDigits: 1 }], ['en', 12]])
    assert.deepEqual(plain(new window.Intl.NumberFormat(locale, options).formatToParts(value)), known(locale, value, options), `${locale} ${value}`);
  assert.equal(window.eval('new Intl.RelativeTimeFormat("en").format(-2, "day")'), window.eval('new Date(Date.now() - 1728e5).toLocaleDateString("en")'));
});
