'use strict';
// Selector matching for jsdom that answers the selectors this code base uses directly on the node links
// (symbol-tree.cjs), and leaves everything else (parse errors, rare pseudo-classes, quirks and XML documents) to
// nwsapi, jsdom's own engine. Answers are the same as nwsapi's, its deviations from the standard included; where those
// would be awkward the selector is left to nwsapi. runtime/jsdom-parity.test.mjs compares the two on the real pages.
const { LINK, following } = require('./symbol-tree.cjs');
let domSymbolTree;
/** Called with jsdom's tree once it is loaded (patches.cjs). */
exports.useTree = tree => { domSymbolTree = tree; };

const NAME = '-?(?:[_a-zA-Z]|[^\\x00-\\x9f])(?:[-\\w]|[^\\x00-\\x9f])*|--(?:[-\\w]|[^\\x00-\\x9f])*';
const SPACE = '[ \\t\\r\\n\\f]*';
const COMPOUND = new RegExp(`(\\*)|#(${NAME})|\\.(${NAME})|\\[${SPACE}(${NAME})${SPACE}(?:([~|^$*]?=)${SPACE}(?:"([^"\\\\\\r\\n\\f]*)"|'([^'\\\\\\r\\n\\f]*)'|(${NAME}))${SPACE})?\\]|:([-a-zA-Z]+)(\\()?|(${NAME})`, 'y');
const COMBINATOR = /[ \t\r\n\f]*([>+~]|[ \t\r\n\f])[ \t\r\n\f]*/y;
const ELEMENT_PSEUDO = /::[-a-zA-Z]+(?!\()/y;
const COMMA = /[ \t\r\n\f]*,[ \t\r\n\f]*/y;
// Attributes whose values nwsapi compares without regard to case in HTML documents.
const ANY_CASE = new Set(('accept accept-charset align alink axis bgcolor charset checked clear codetype color compact declare defer dir direction '
  + 'disabled enctype face frame hreflang http-equiv lang language link media method multiple nohref noresize noshade nowrap readonly rel rev rules '
  + 'scope scrolling selected shape target text type valign valuetype vlink').split(' '));
const PLAIN_PSEUDOS = new Set(['root', 'first-child', 'last-child', 'only-child', 'checked', 'disabled', 'enabled', 'scope', 'empty']);

/**
 * A selector list as arrays of compounds from right to left, or null when nwsapi has to answer. With `loose`, a
 * pseudo-class or pseudo-element that only nwsapi knows is kept as 'unknown', which matches everything.
 */
function parse(text, nested = false, loose = false) {
  let at = 0;
  const end = text.length, list = [];
  const take = pattern => { pattern.lastIndex = at; const match = pattern.exec(text); if (match) at = pattern.lastIndex; return match; };
  const trimmed = text.replace(/^[ \t\r\n\f]+|[ \t\r\n\f]+$/g, '');
  if (trimmed !== text) return parse(trimmed, nested, loose);
  if (!end || /[\0\\]/.test(text)) return null;
  for (;;) {
    const chain = [];
    let combinator = '';
    for (;;) {
      const compound = { name: null, id: null, classes: null, attributes: null, pseudos: null, combinator, any: false };
      let parts = 0;
      for (;; parts++) {
        const start = at;
        if (loose && take(ELEMENT_PSEUDO)) { (compound.pseudos ??= []).push(UNKNOWN); continue; }
        const match = take(COMPOUND);
        if (!match) break;
        const [, any, id, cls, attribute, operator, double, single, bare, pseudo, open, name] = match;
        if (any || name) {
          if (parts) return null;
          if (any) compound.any = true;
          else if (name !== name.toLowerCase()) return null;
          else compound.name = name;
        } else if (id) {
          if (compound.id !== null || id === 'null') return null;
          compound.id = id;
        } else if (cls) {
          if (cls === 'null') return null;
          (compound.classes ??= []).push(cls);
        } else if (attribute) {
          if (attribute !== attribute.toLowerCase()) return null;
          const value = double ?? single ?? bare;
          if (operator === '~=' && (!value || /\s/.test(value))) return null;
          const fold = operator !== undefined && ANY_CASE.has(attribute);
          (compound.attributes ??= []).push({ name: attribute, operator: operator ?? '', value: fold ? value.toLowerCase() : value, fold });
        } else {
          const kind = pseudo.toLowerCase();
          if (!open) {
            if (!PLAIN_PSEUDOS.has(kind) || (nested && kind === 'scope')) {
              if (!loose) return null;
              (compound.pseudos ??= []).push(UNKNOWN);
            } else (compound.pseudos ??= []).push({ kind, list: null });
          } else {
            const known = kind === 'not' || kind === 'is' || kind === 'where';
            if (!known && !loose) return null;
            const close = closing(text, at);
            if (close < 0) return null;
            const inner = known ? parse(text.slice(at, close), true) : null;
            if (!inner && !loose) return null;
            at = close + 1;
            if (!inner) (compound.pseudos ??= []).push(UNKNOWN);
            else (compound.pseudos ??= []).push({ kind: kind === 'where' ? 'is' : kind, list: inner });
          }
        }
        if (at === start) return null;
      }
      if (!parts) return null;
      chain.push(compound);
      if (at === end) break;
      const before = at;
      if (take(COMMA)) { at = before; break; }
      const match = take(COMBINATOR);
      if (!match) return null;
      combinator = /\s/.test(match[1]) ? ' ' : match[1];
    }
    // chain[i].combinator joins it to chain[i-1]; matching goes from the last compound to the first.
    list.push(chain);
    if (at === end) return list;
    if (!take(COMMA) || at === end) return null;
  }
}
const UNKNOWN = { kind: 'unknown', list: null };
/** The index of the parenthesis that closes the one opened just before `at`. */
function closing(text, at) {
  let depth = 1, quote = '';
  for (; at < text.length; at++) {
    const c = text[at];
    if (quote) { if (c === quote) quote = ''; } else if (c === '"' || c === "'") quote = c;
    else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return at;
  }
  return -1;
}

const remember = make => {
  const known = new Map();
  return text => {
    let list = known.get(text);
    if (list === undefined) { list = make(text); if (known.size > 20000) known.clear(); known.set(text, list); }
    return list;
  };
};
const parsedList = remember(text => parse(text)), looseList = remember(text => parse(text, false, true));

// ---- matching -------------------------------------------------------------------------------------------------------
const attributeOf = (node, name) => {
  const list = node.object._attributeList;
  for (let i = 0; i < list.length; i++) if (list[i]._jeName === name) return list[i]._value;
  return null;
};
const hasAttribute = (node, name) => attributeOf(node, name) !== null;
function attributeMatches(node, { name, operator, value, fold }) {
  let actual = attributeOf(node, name);
  if (operator === '') return actual !== null;
  if (value === '') return actual === '';
  // nwsapi tests a regular expression on the attribute, and a missing one reads as "null" there.
  if (actual === null) actual = 'null'; else if (fold) actual = actual.toLowerCase();
  return attributeValueMatches(actual, operator, value);
}
function attributeValueMatches(actual, operator, value) {
  switch (operator) {
    case '=': return actual === value;
    case '^=': return actual.startsWith(value);
    case '$=': return actual.endsWith(value);
    case '*=': return actual.includes(value);
    case '|=': return actual === value || actual.startsWith(value + '-');
    default: return actual === value || actual.split(/\s/).includes(value);
  }
}
const previousElement = node => { do node = node.previous; while (node !== null && node.name === null); return node; };
const nextElement = node => { do node = node.next; while (node !== null && node.name === null); return node; };
const parentElement = node => { const { parent } = node; return parent !== null && parent.name !== null ? parent : null; };
const DISABLEABLE = new Set(['button', 'fieldset', 'input', 'optgroup', 'option', 'select', 'textarea']);
function isDisabled(node) {
  const { name } = node;
  if (hasAttribute(node, 'disabled')) return true;
  if (name === 'optgroup') return false;
  let above = parentElement(node);
  if (name === 'option') return above !== null && above.name === 'optgroup' && hasAttribute(above, 'disabled');
  for (; above !== null; above = parentElement(above)) {
    if (above.name !== 'fieldset' || !above.html || !hasAttribute(above, 'disabled')) continue;
    let legend = above.first;
    while (legend !== null && legend.name !== 'legend') legend = legend.next;
    let inside = legend === null ? null : node;
    while (inside !== null && inside !== legend) inside = inside.parent;
    if (inside === null) return true;
  }
  return false;
}
function pseudoMatches(node, { kind, list }, scope) {
  switch (kind) {
    case 'not': return !anyMatches(node, list, scope);
    case 'is': return anyMatches(node, list, scope);
    case 'first-child': return previousElement(node) === null;
    case 'last-child': return nextElement(node) === null;
    case 'only-child': return previousElement(node) === null && nextElement(node) === null;
    case 'scope': return node === scope;
    case 'unknown': return true;
    case 'root': return node.parent !== null && node.parent === node.object._ownerDocument[LINK];
    case 'empty': {
      for (let child = node.first; child !== null; child = child.next) if (child.name !== null || child.object.nodeType === 3) return false;
      return true;
    }
    case 'checked': {
      if (!node.html) return false;
      if (node.name === 'input') { const { type } = node.object; return (type === 'checkbox' || type === 'radio') && node.object.checked; }
      return node.name === 'option' && node.object.selected;
    }
    case 'disabled': return node.html && DISABLEABLE.has(node.name) && isDisabled(node);
    default: return node.html && DISABLEABLE.has(node.name) && !isDisabled(node);
  }
}
function compoundMatches(node, compound, scope) {
  if (compound.name !== null && compound.name !== node.name) return false;
  if (compound.id !== null && compound.id !== node.id) return false;
  const { classes, attributes, pseudos } = compound;
  if (classes !== null) {
    const own = node.classes;
    if (own.length === 0) return false;
    if (classes.length === 1) {
      if (own.length === 1 ? own[0] !== classes[0] : !own.includes(classes[0])) return false;
    } else {
      for (let i = 0; i < classes.length; i++) if (!own.includes(classes[i])) return false;
    }
  }
  if (attributes !== null) for (let i = 0; i < attributes.length; i++) if (!attributeMatches(node, attributes[i])) return false;
  if (pseudos !== null) for (let i = 0; i < pseudos.length; i++) if (!pseudoMatches(node, pseudos[i], scope)) return false;
  return true;
}
/** Whether chain[0..i] matches with chain[i] at `node`. */
function chainMatches(node, chain, i, scope) {
  if (!compoundMatches(node, chain[i], scope)) return false;
  if (i === 0) return true;
  switch (chain[i].combinator) {
    case '>': node = parentElement(node); return node !== null && chainMatches(node, chain, i - 1, scope);
    case '+': node = previousElement(node); return node !== null && chainMatches(node, chain, i - 1, scope);
    case '~':
      while ((node = previousElement(node)) !== null) if (chainMatches(node, chain, i - 1, scope)) return true;
      return false;
    default:
      while ((node = parentElement(node)) !== null) if (chainMatches(node, chain, i - 1, scope)) return true;
      return false;
  }
}
function anyMatches(node, list, scope) {
  for (let i = 0; i < list.length; i++) if (chainMatches(node, list[i], list[i].length - 1, scope)) return true;
  return false;
}

/** Only standards-mode HTML documents: elsewhere names and classes compare differently. */
const applies = impl => {
  const document = impl._ownerDocument;
  return document._parsingMode === 'html' && document._mode !== 'quirks';
};
const within = (node, root) => { while (node !== null && node !== root) node = node.parent; return node !== null; };

// ---- the index: which attached elements have a class, an attribute or a name ------------------------------------------
const depthOf = node => { let depth = 0; for (; node !== null; node = node.parent) depth++; return depth; };
function inTreeOrder(a, b) {
  if (a === b) return 0;
  let da = depthOf(a), db = depthOf(b);
  const deeper = da - db;
  while (da > db) { a = a.parent; da--; }
  while (db > da) { b = b.parent; db--; }
  if (a === b) return deeper;                                // one contains the other: the container first
  while (a.parent !== b.parent) { a = a.parent; b = b.parent; }
  if (a.parent === null) return 0;
  return domSymbolTree.index(a.object) - domSymbolTree.index(b.object);
}
/**
 * Elements with one key, in tree order. An element that left the document, or no longer has the key, may stay in a
 * bucket until it is next sorted: every element taken from a bucket is tested in full and must be below the root asked.
 */
class Bucket {
  constructor(index = null, kind = 0, key = null) { this.nodes = new Set(); this.sorted = true; this.queried = false; this.index = index; this.kind = kind; this.key = key; }
  add(node) {
    this.nodes.add(node);
    if (this.sorted && this.nodes.size > 1) {
      this.sorted = false;
      this.index?.dirty.add(this);
    }
  }
  ordered(document) {
    this.queried = true;
    if (this.sorted) return this.nodes;
    if (this.index !== null && this.nodes.size > 64) {
      this.index.sortLargeDirty();
      if (this.sorted) return this.nodes;
    }
    this.sorted = true;
    this.index?.dirty.delete(this);
    const present = [];
    for (const node of this.nodes) if (node.object._attached && node.object._ownerDocument === document) present.push(node);
    if (present.length <= 64) return (this.nodes = new Set(present.sort(inTreeOrder)));
    // Many: one walk over the document is cheaper than comparing positions.
    const wanted = new Set(present), nodes = new Set();
    const root = document[LINK];
    for (let node = root; node !== null; node = following(node, root, false)) if (wanted.has(node)) nodes.add(node);
    return (this.nodes = nodes);
  }
}
/**
 * Built by one walk at a document's first query that needs it. The hooks in patches.cjs then report what enters the
 * document (`add`, taken in at the next query, so what leaves again before that costs nothing) and what changes.
 * Attributes are indexed only under the names that a selector has asked for.
 */
class Index {
  constructor(document) {
    this.document = document;
    this.classes = new Map(); this.names = new Map();
    this.attributes = new Map();                             // attribute name -> elements that have it
    this.values = new Map();                                 // attribute name -> value -> elements
    this.dirty = new Set();
    this.pending = []; this.left = 0;
    const root = document[LINK];
    for (let node = following(root, root, false); node !== null; node = following(node, root, false)) if (node.name !== null) this.take(node);
    this.settled();
  }
  settled() {
    for (const map of [this.classes, this.names]) for (const bucket of map.values()) bucket.sorted = true;
    this.dirty.clear();
  }
  put(map, key, node, kind = 0) {
    let bucket = map.get(key);
    if (bucket === undefined) map.set(key, bucket = new Bucket(this, kind, key));
    bucket.add(node);
  }
  /** Sorts all large unsorted buckets that selectors have queried in one single walk over the document. */
  sortLargeDirty() {
    let dirtyNames = null, dirtyClasses = null, dirtyOther = null;
    for (const bucket of this.dirty) {
      if (!bucket.queried || bucket.nodes.size <= 64) continue;
      this.dirty.delete(bucket);
      bucket.sorted = true;
      if (bucket.kind === 1) {
        (dirtyNames ??= new Map()).set(bucket.key, bucket.nodes = new Set());
      } else if (bucket.kind === 2) {
        (dirtyClasses ??= new Map()).set(bucket.key, bucket.nodes = new Set());
      } else {
        const wanted = bucket.nodes, fresh = new Set();
        bucket.nodes = fresh;
        (dirtyOther ??= []).push([wanted, fresh]);
      }
    }
    if (dirtyNames === null && dirtyClasses === null && dirtyOther === null) return;
    const root = this.document[LINK];
    for (let node = following(root, root, false); node !== null; node = following(node, root, false)) {
      if (node.name === null) continue;
      if (dirtyNames !== null) {
        const set = dirtyNames.get(node.name);
        if (set !== undefined) set.add(node);
      }
      if (dirtyClasses !== null) {
        const { classes } = node;
        for (let i = 0; i < classes.length; i++) {
          const set = dirtyClasses.get(classes[i]);
          if (set !== undefined) set.add(node);
        }
      }
      if (dirtyOther !== null) {
        for (let i = 0; i < dirtyOther.length; i++) {
          if (dirtyOther[i][0].has(node)) dirtyOther[i][1].add(node);
        }
      }
    }
  }
  take(node) {
    this.put(this.names, node.name, node, 1);
    const { classes } = node;
    for (let i = 0; i < classes.length; i++) this.put(this.classes, classes[i], node, 2);
    if (this.attributes.size === 0) return;
    const list = node.object._attributeList;
    for (let i = 0; i < list.length; i++) {
      const name = list[i]._jeName, bucket = this.attributes.get(name);
      if (bucket === undefined) continue;
      bucket.add(node);
      const values = this.values.get(name);
      if (values !== undefined) this.put(values, attributeOf(node, name), node);
    }
  }
  add(node) { this.pending.push(node); }
  remove() { this.left++; }
  /** Brings the index up to date, or gives up (null) when most of what it holds has left the document. */
  current() {
    if (this.left > 20000) return null;
    const { pending } = this;
    if (pending.length > 0) {
      this.pending = [];
      for (let i = 0; i < pending.length; i++) if (pending[i].object._attached) this.take(pending[i]);
    }
    return this;
  }
  classesChanged(node, before = []) {
    const next = node.classes;
    for (let i = 0; i < next.length; i++) {
      const cls = next[i];
      if (before.length === 0 || !before.includes(cls)) this.put(this.classes, cls, node, 2);
    }
  }
  attributeChanged(node, name, before) {
    const bucket = this.attributes.get(name);
    if (bucket === undefined) return;
    const now = attributeOf(node, name);
    if (now === null) return;
    // One that did not have it may stand there from an earlier time, and at the place it had then.
    if (before === null || !bucket.nodes.has(node)) bucket.add(node);
    const values = this.values.get(name);
    if (values !== undefined) this.put(values, now, node);
  }
  withAttribute(name) {
    const known = this.attributes.get(name);
    if (known !== undefined) return known;
    // One walk for this name and all others that selectors have asked for in any document of this process.
    askedAttributes.add(name);
    const added = new Map();
    for (const each of askedAttributes) if (!this.attributes.has(each)) added.set(each, new Bucket(this));
    const root = this.document[LINK];
    for (let node = root; node !== null; node = following(node, root, false)) {
      if (node.name === null) continue;
      const list = node.object._attributeList;
      for (let i = 0; i < list.length; i++) added.get(list[i]._jeName)?.nodes.add(node);
    }
    for (const [each, bucket] of added) this.attributes.set(each, bucket);
    return added.get(name);
  }
  withValue(name, value) {
    let values = this.values.get(name);
    if (values === undefined) {
      const bucket = this.withAttribute(name);
      this.values.set(name, values = new Map());
      for (const node of bucket.ordered(this.document)) { const own = attributeOf(node, name); if (own !== null) this.put(values, own, node); }
      for (const found of values.values()) { found.sorted = true; this.dirty.delete(found); }
    }
    return values.get(value) ?? EMPTY;
  }
  /** The smallest bucket that has every element `compound` can match, or null when nothing narrows it down. */
  candidates(compound) {
    let best = null;
    const consider = bucket => { if (best === null || bucket.nodes.size < best.nodes.size) best = bucket; };
    if (compound.classes !== null) for (const cls of compound.classes) consider(this.classes.get(cls) ?? EMPTY);
    if (compound.name !== null) consider(this.names.get(compound.name) ?? EMPTY);
    // A test that can also hold for a missing attribute (see attributeMatches) narrows nothing.
    if (compound.attributes !== null && (best === null || best.nodes.size > 8)) for (const { name, operator, value, fold } of compound.attributes) {
      if (operator === '=' && !fold && value !== 'null') consider(this.withValue(name, value));
      else if (operator === '' || value === '' || !attributeValueMatches('null', operator, value)) consider(this.withAttribute(name));
    }
    return best;
  }
}
const EMPTY = new Bucket(), askedAttributes = new Set();
const indexOf = document => document._jeIndex?.current() ?? (document._jeIndex = new Index(document));

/** Tests every node of `nodes` (all below `root`, in tree order), or null after `limit` nodes. */
function walk(root, list, scope, all, limit) {
  const results = [], single = list.length === 1 ? list[0] : null, at = single === null ? 0 : single.length - 1;
  const name = single === null ? null : single[at].name;
  for (let node = following(root, root, false); node !== null; node = following(node, root, false)) {
    if (--limit < 0) return null;
    if (node.name === null || (name !== null && name !== node.name)) continue;
    if (single === null ? !anyMatches(node, list, scope) : !chainMatches(node, single, at, scope)) continue;
    results.push(node.object);
    if (!all) break;
  }
  return results;
}

/**
 * For `.rare input`: when an ancestor in the selector is rare, only what is below those elements is tested. Null when
 * no ancestor is, or it holds too much.
 */
function below(document, index, root, chain, scope, all) {
  const at = chain.length - 1;
  let few = null, position = -1;
  for (let i = at - 1; i >= 0 && (chain[i + 1].combinator === ' ' || chain[i + 1].combinator === '>'); i--) {
    const bucket = index.candidates(chain[i]);
    if (bucket !== null && bucket.nodes.size <= 8 && (few === null || bucket.nodes.size < few.nodes.size)) { few = bucket; position = i; }
  }
  if (few === null) return null;
  const results = [], { name } = chain[at];
  let limit = 400, last = null;
  for (const top of few.ordered(document)) {
    if (last !== null && within(top, last)) continue;        // its descendants were tested with those of `last`
    if (!compoundMatches(top, chain[position], scope)) continue;
    last = top;
    for (let node = following(top, top, false); node !== null; node = following(node, top, false)) {
      if (--limit < 0) return null;
      if (node.name === null || (name !== null && name !== node.name)) continue;
      if (!chainMatches(node, chain, at, scope) || node === root || !within(node, root)) continue;
      results.push(node.object);
      if (!all) return results;
    }
  }
  return results;
}

/**
 * querySelectorAll (`all`) or querySelector over the descendants of `impl`: an array of impls in tree order, or null
 * when nwsapi has to answer.
 */
exports.select = (impl, selectors, all) => {
  const list = parsedList(selectors);
  if (list === null || !applies(impl)) return null;
  const root = impl[LINK];
  let scope = root;
  if (root.name === null) {                                  // :scope of a document or fragment
    const { documentElement } = impl;
    scope = documentElement ? documentElement[LINK] : null;
  }
  if (!impl._attached) return walk(root, list, scope, all, Infinity);
  const document = impl._ownerDocument;
  if (list.length === 1) {
    // An id in the last compound names the only elements that can match.
    const chain = list[0], last = chain[chain.length - 1];
    if (last.id !== null) {
      const found = document._ids[last.id];
      if (found === undefined) return [];
      if (found.length === 1) {
        const node = found[0][LINK];
        return node !== root && within(node, root) && chainMatches(node, chain, chain.length - 1, scope) ? [found[0]] : [];
      }
    }
  }
  if (root !== document[LINK]) {
    // If an index is already built, rule out impossible single-chain queries in O(1) before walking descendants.
    if (list.length === 1 && document._jeIndex !== undefined) {
      const existing = document._jeIndex.current();
      if (existing !== null) {
        const last = list[0][list[0].length - 1];
        if (last.name !== null && (existing.names.get(last.name)?.nodes.size ?? 0) === 0) return [];
        if (last.classes !== null) {
          for (let i = 0; i < last.classes.length; i++) if ((existing.classes.get(last.classes[i])?.nodes.size ?? 0) === 0) return [];
        }
      }
    }
    // Most elements asked hold only a few nodes.
    const results = walk(root, list, scope, all, 60);
    if (results !== null) return results;
  }
  const index = indexOf(document), buckets = [];
  let total = 0;
  for (const chain of list) {
    const bucket = index.candidates(chain[chain.length - 1]);
    if (bucket === null) return walk(root, list, scope, all, Infinity);
    buckets.push(bucket);
    total += bucket.nodes.size;
  }
  if (total === 0) return [];
  if (list.length === 1 && total > 40) {
    const results = below(document, index, root, list[0], scope, all);
    if (results !== null) return results;
  }
  if (root !== document[LINK] && total > 60) {
    // A test of a candidate climbs to the document; a node of a medium-sized element fails its test at once.
    const results = walk(root, list, scope, all, total * 6);
    if (results !== null) return results;
  }
  const results = [];
  for (let i = 0; i < list.length; i++) {
    const chain = list[i], at = chain.length - 1;
    for (const node of buckets[i].ordered(document)) {
      if (node === root || !within(node, root) || !chainMatches(node, chain, at, scope)) continue;
      results.push(node);
      if (!all) break;
    }
  }
  if (list.length > 1 && results.length > 1) return [...new Set(results)].sort(inTreeOrder).slice(0, all ? undefined : 1).map(node => node.object);
  for (let i = 0; i < results.length; i++) results[i] = results[i].object;
  return results;
};

/** The inputs that can be in a radio button's group, whose root this is; the caller tests each. */
exports.inputs = root => {
  const document = root._ownerDocument;
  if (!root._attached) return null;
  const found = [];
  for (const node of (indexOf(document).names.get('input') ?? EMPTY).ordered(document)) if (node.object._attached && node.object._ownerDocument === document) found.push(node.object);
  return found;
};

/** Attached HTML <label> elements of a document in tree order, via the document index. */
exports.labels = document => {
  if (!document._attached) return null;
  const found = [];
  for (const node of (indexOf(document).names.get('label') ?? EMPTY).ordered(document)) {
    if (node.html && node.object._attached && node.object._ownerDocument === document) found.push(node.object);
  }
  return found;
};

/** Rightmost selector keys for CSS rule indexing (styles.cjs): [{ kind: 0|1|2|3, value }], or null for universal. */
exports.ruleKeys = selector => {
  const list = parsedList(selector) ?? looseList(selector);
  if (list === null) return null;
  const keys = [];
  for (let i = 0; i < list.length; i++) {
    const chain = list[i], last = chain[chain.length - 1];
    if (last.id !== null) keys.push({ kind: 1, value: last.id });
    else if (last.classes !== null && last.classes.length > 0) keys.push({ kind: 2, value: last.classes[0] });
    else if (last.name !== null) keys.push({ kind: 3, value: last.name });
    else keys.push({ kind: 0, value: null });
  }
  return keys;
};

const usesScope = list => list.some(chain => chain.some(({ pseudos }) => pseudos !== null && pseudos.some(({ kind }) => kind === 'scope')));
/** Element.matches: true, false, or null when nwsapi has to answer. */
exports.matches = (impl, selectors) => {
  const list = parsedList(selectors);
  return list === null || !applies(impl) || usesScope(list) ? null : anyMatches(impl[LINK], list, null);
};
/** Whether a style rule applies: as `matches`, and also false when what is known of its selector already rules it out. */
exports.styles = (impl, selectors) => {
  const list = parsedList(selectors) ?? looseList(selectors);
  if (list === null || !applies(impl) || usesScope(list)) return null;
  const matched = anyMatches(impl[LINK], list, null);
  return matched && parsedList(selectors) === null ? null : matched;
};
/** Element.closest: an impl, null, or undefined when nwsapi has to answer. */
exports.closest = (impl, selectors) => {
  const list = parsedList(selectors);
  if (list === null || !applies(impl) || usesScope(list)) return undefined;
  for (let node = impl[LINK]; node !== null; node = parentElement(node)) if (anyMatches(node, list, null)) return node.object;
  return null;
};
exports.parse = parse;
