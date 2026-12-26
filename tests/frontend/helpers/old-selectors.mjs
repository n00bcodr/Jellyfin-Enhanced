/**
 * Make a page's selector engine an old one: before Chrome 88 (Tizen and webOS TVs), `:is()` and `:where()` in
 * querySelector, querySelectorAll, matches or closest throw a SyntaxError. Put back when the test ends, for a window
 * that several tests share.
 * @param {import('node:test').TestContext} t
 * @param {{ window: Window }} h
 */
export function withoutIs(t, { window }) {
  for (const type of ['Document', 'DocumentFragment', 'Element']) {
    const proto = window[type].prototype;
    for (const name of ['querySelector', 'querySelectorAll', 'matches', 'closest']) {
      const native = proto[name];
      if (typeof native !== 'function') continue;
      proto[name] = function (selector) {
        if (/:(?:is|where)\(/.test(String(selector))) throw new window.DOMException(`'${selector}' is not a valid selector.`, 'SyntaxError');
        return native.call(this, selector);
      };
      t.after(() => { proto[name] = native; });
    }
  }
}
