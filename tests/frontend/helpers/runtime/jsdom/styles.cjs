'use strict';
// Computed styles. jsdom writes every declaration that applies to an element, one by one, through cssstyle's parsers,
// for every element asked, again after every change to the document, and once more into the object it returns. The
// outcome depends only on the text of those declarations, so it is worked out once per process for each list of them.
// A stored declaration is only read; what getComputedStyle returns is a copy.

const bounded = (map, limit) => { if (map.size > limit) map.clear(); return map; };

/** The declaration objects (cssstyle) by the text of what was written to them, in order. */
const cascaded = new Map();
exports.cascaded = { get: key => cascaded.get(key), set: (key, declaration) => bounded(cascaded, 5000).set(key, declaration) };

/** The declarations of some style blocks as one text. */
exports.keyOf = blocks => {
  let key = '';
  for (const style of blocks) {
    for (let i = 0; i < style.length; i++) {
      const property = style[i];
      key += `${property}\0${style.getPropertyValue(property)}\0${style.getPropertyPriority(property)}\0`;
    }
  }
  return key;
};

/** An element's inline style, or null when it has none and never had to make the object. */
exports.inlineStyle = impl => {
  if (impl._jeStyle === null && !impl._jeStyleText) return null;
  return impl.style;
};

/** A copy of a declaration made without a callback or an owner. */
function copy(declaration, CSSStyleDeclaration) {
  const made = new CSSStyleDeclaration();
  made._values = new Map(declaration._values);
  made._priorities = new Map(declaration._priorities);
  made._length = declaration._length;
  for (const key of Object.keys(declaration)) made[key] = declaration[key];
  return made;
}

const complete = new WeakMap();   // the element's own declaration → its resolved values as text → the whole
/** What getComputedStyle returns: the element's declaration completed with the resolved values, `[property, value]`. */
exports.completed = (declaration, resolved, CSSStyleDeclaration, build) => {
  let known = complete.get(declaration);
  if (known === undefined) complete.set(declaration, known = new Map());
  let key = '';
  for (const [, value] of resolved) key += `${value}\0`;
  let whole = known.get(key);
  if (whole === undefined) known.set(key, whole = build());
  return copy(whole, CSSStyleDeclaration);
};

/** A pure function of a string and at most one flag, answered from memory when it was asked before. */
exports.remembered = fn => {
  const plain = new Map(), flagged = new Map();
  return function (value, flag) {
    if (typeof value !== 'string' || (flag !== undefined && typeof flag !== 'boolean')) return Reflect.apply(fn, this, arguments);
    const known = flag ? flagged : plain;
    let result = known.get(value);
    if (result === undefined && !known.has(value)) {
      result = fn(value, flag);
      if (result === null || typeof result !== 'object') bounded(known, 20000).set(value, result);
    }
    return result;
  };
};

const sheets = new Map();
/** A deep copy of a parsed stylesheet: plain data in objects of cssom's classes, which refer to one another. */
function copySheet(sheet) {
  const copies = new Map();
  const of = value => {
    if (value === null || typeof value !== 'object') return value;
    let made = copies.get(value);
    if (made !== undefined) return made;
    made = Array.isArray(value) ? [] : Object.create(Object.getPrototypeOf(value));
    copies.set(value, made);
    for (const key of Object.keys(value)) made[key] = of(value[key]);
    return made;
  };
  return of(sheet);
}
/** cssom.parse(text), whose result the caller may change. A text that cannot be parsed throws each time. */
exports.parseSheet = (text, cssom) => {
  const key = String(text);
  if (!sheets.has(key)) bounded(sheets, 500).set(key, cssom.parse(text));
  return copySheet(sheets.get(key));
};
