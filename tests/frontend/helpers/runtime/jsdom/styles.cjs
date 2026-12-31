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

const { LINK } = require('./symbol-tree.cjs');
const selectors = require('./selectors.cjs');

const sheets = new Map();
const lazySheets = new WeakMap();
const materializedSheets = new WeakSet();
const wrappedProtos = new WeakSet();
/** A deep copy of a parsed stylesheet: plain data in objects of cssom's classes, which refer to one another. */
function copySheet(sheet, target) {
  const copies = new Map();
  if (target !== undefined) copies.set(sheet, target);
  const of = value => {
    if (value === null || typeof value !== 'object') return value;
    let made = copies.get(value);
    if (made !== undefined) return made;
    made = Array.isArray(value) ? [] : Object.create(Object.getPrototypeOf(value));
    copies.set(value, made);
    for (const key of Object.keys(value)) made[key] = of(value[key]);
    return made;
  };
  if (target !== undefined) {
    for (const key of Object.keys(sheet)) target[key] = of(sheet[key]);
    return target;
  }
  return of(sheet);
}

function rulesHaveImports(cssRules) {
  if (!cssRules) return false;
  for (let i = 0; i < cssRules.length; i++) {
    if (cssRules[i].href) return true;
    if (cssRules[i].cssRules && rulesHaveImports(cssRules[i].cssRules)) return true;
  }
  return false;
}

/**
 * Indexes a stylesheet's rules by rightmost selector key (id, class, tag, or universal) while preserving declaration
 * order, so getComputedStyle only tests candidate rules instead of every rule in every stylesheet.
 */
function buildRuleIndex(sheet) {
  const byId = new Map(), byClass = new Map(), byTag = new Map(), universal = [];
  let order = 0;
  const addTo = (map, key, entry) => {
    let list = map.get(key);
    if (list === undefined) map.set(key, list = []);
    list.push(entry);
  };
  const take = rule => {
    const selector = rule.selectorText;
    if (typeof selector !== 'string') return;
    const entry = { order: order++, rule };
    const keys = selectors.ruleKeys(selector);
    if (keys === null) { universal.push(entry); return; }
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (k.kind === 0) universal.push(entry);
      else if (k.kind === 1) addTo(byId, k.value, entry);
      else if (k.kind === 2) addTo(byClass, k.value, entry);
      else addTo(byTag, k.value, entry);
    }
  };
  const rules = sheet.cssRules;
  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i];
    if (rule.media) {
      if (Array.prototype.indexOf.call(rule.media, 'screen') !== -1) {
        const inner = rule.cssRules;
        for (let j = 0; j < inner.length; j++) take(inner[j]);
      }
    } else {
      take(rule);
    }
  }
  return { byId, byClass, byTag, universal };
}

function materialize(shell) {
  const entry = lazySheets.get(shell);
  if (entry !== undefined) {
    lazySheets.delete(shell);
    materializedSheets.add(shell);
    delete shell.cssRules;
    copySheet(entry.sheet, shell);
  }
  return shell;
}

function wrapPrototype(proto) {
  if (wrappedProtos.has(proto)) return;
  wrappedProtos.add(proto);
  for (const name of ['insertRule', 'deleteRule']) {
    const orig = proto[name];
    proto[name] = function (...args) {
      if (lazySheets.has(this)) materialize(this);
      return orig.apply(this, args);
    };
  }
}

/**
 * cssom.parse(text), whose result the caller may change. Most <style> blocks are never mutated (or only read by
 * getComputedStyle), so we return a lazy CSSStyleSheet shell that shares the cached read-only master and rule index
 * until cssRules, insertRule, or deleteRule is touched.
 */
exports.parseSheet = (text, cssom) => {
  const key = String(text);
  let entry = sheets.get(key);
  if (entry === undefined) {
    const sheet = cssom.parse(text);
    entry = { sheet, hasImports: rulesHaveImports(sheet.cssRules), ruleIndex: null };
    bounded(sheets, 500).set(key, entry);
  }
  wrapPrototype(cssom.CSSStyleSheet.prototype);
  const shell = Object.create(cssom.CSSStyleSheet.prototype);
  shell.parentStyleSheet = null;
  lazySheets.set(shell, entry);
  Object.defineProperty(shell, 'cssRules', {
    configurable: true,
    enumerable: true,
    get() { return materialize(this).cssRules; },
    set(value) { materialize(this).cssRules = value; },
  });
  return shell;
};

exports.hasImports = sheet => {
  const entry = lazySheets.get(sheet);
  return entry !== undefined ? entry.hasImports : true;
};

const defaultIndexes = new WeakMap();
function indexForSheet(sheet) {
  const entry = lazySheets.get(sheet);
  if (entry !== undefined) return (entry.ruleIndex ??= buildRuleIndex(entry.sheet));
  if (materializedSheets.has(sheet)) return null;          // materialized & potentially mutated
  // Default UA stylesheet (static and never mutated).
  let idx = defaultIndexes.get(sheet);
  if (idx === undefined) defaultIndexes.set(sheet, idx = buildRuleIndex(sheet));
  return idx;
}

/**
 * Calls handleRule for each matching rule of `sheet` in document order, using the rule index when the sheet is
 * unmodified and the element is an HTML element in a standards-mode HTML document. Returns false to fall back to
 * jsdom's linear scan.
 */
exports.forEachMatchingRule = (sheet, elementImpl, matches, handleRule) => {
  const doc = elementImpl._ownerDocument;
  const link = elementImpl[LINK];
  if (doc._parsingMode !== 'html' || doc._mode === 'quirks' || !link || !link.html) return false;
  const idx = indexForSheet(sheet);
  if (idx === null) return false;
  const { byId, byClass, byTag, universal } = idx;
  const lists = [];
  if (universal.length > 0) lists.push(universal);
  const tagList = byTag.get(link.name);
  if (tagList !== undefined) lists.push(tagList);
  if (link.id !== null) {
    const idList = byId.get(link.id);
    if (idList !== undefined) lists.push(idList);
  }
  const { classes } = link;
  for (let i = 0; i < classes.length; i++) {
    const clsList = byClass.get(classes[i]);
    if (clsList !== undefined) lists.push(clsList);
  }
  if (lists.length === 0) return true;
  if (lists.length === 1) {
    const list = lists[0];
    let lastOrder = -1;
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (item.order === lastOrder) continue;
      lastOrder = item.order;
      if (matches(item.rule, elementImpl)) handleRule(item.rule);
    }
    return true;
  }
  const combined = [];
  for (let i = 0; i < lists.length; i++) {
    const list = lists[i];
    for (let j = 0; j < list.length; j++) combined.push(list[j]);
  }
  combined.sort((a, b) => a.order - b.order);
  let lastOrder = -1;
  for (let i = 0; i < combined.length; i++) {
    const item = combined[i];
    if (item.order === lastOrder) continue;
    lastOrder = item.order;
    if (matches(item.rule, elementImpl)) handleRule(item.rule);
  }
  return true;
};
