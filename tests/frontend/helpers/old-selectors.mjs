/** All an engine before Chrome 88 takes in a `:not()`: one simple selector (a tag, a class, an id, an attribute or a pseudo-class). */
const SIMPLE = /^(?:\*|[#.]?(?:[\w-]|\\.|[^\0-\x7f])+|\[[^\]]*\]|:(?!not\()[\w-]+(?:\([^()]*\))?)$/;

/**
 * Whether an engine before Chrome 88 (Tizen and webOS TVs) refuses a selector: one with `:is()`, `:where()`, `:has()` (known
 * from Chrome 105 on) or a `:not()` with more in it than one simple selector. Tried in Chromium 87.
 */
export function refusedBefore88(selector) {
  const text = String(selector).replace(/"[^"]*"|'[^']*'/g, '""');
  if (/:(?:is|where|has)\(/.test(text)) return true;
  return [...text.matchAll(/:not\(/g)].some(({ index }) => {
    const start = index + ':not('.length;
    let end = start;
    for (let open = 1; end < text.length; end++) if ((open += { '(': 1, ')': -1 }[text[end]] ?? 0) === 0) break;
    return !SIMPLE.test(text.slice(start, end).trim());
  });
}

/**
 * Make a page's selector engine an old one: querySelector, querySelectorAll, matches and closest throw a SyntaxError for what
 * it refuses. Put back when the test ends, for a window that several tests share.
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
        if (refusedBefore88(selector)) throw new window.DOMException(`'${selector}' is not a valid selector.`, 'SyntaxError');
        return native.call(this, selector);
      };
      t.after(() => { proto[name] = native; });
    }
  }
}
