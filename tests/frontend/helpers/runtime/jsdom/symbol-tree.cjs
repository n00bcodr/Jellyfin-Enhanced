'use strict';
// Drop-in replacement for the symbol-tree package jsdom keeps its nodes in. Same API and results; the difference is
// that the links point at each other instead of going through a symbol property of every node, so walking the tree
// touches one kind of small object. A link also carries what selectors ask an element for (name, id, class tokens),
// kept up to date by the hooks in patches.cjs and read by selectors.cjs.

const TreePosition = Object.freeze({ DISCONNECTED: 1, PRECEDING: 2, FOLLOWING: 4, CONTAINS: 8, CONTAINED_BY: 16 });
const LINK = Symbol('je link');
const NO_CLASSES = Object.freeze([]);

class Link {
  constructor(object) {
    this.object = object;
    this.parent = null;
    this.previous = null;
    this.next = null;
    this.first = null;
    this.last = null;
    this.version = 0;            // bumped whenever a child is added or removed
    this.index = -1;             // valid while indexVersion equals the parent's version
    this.indexVersion = -1;
    this.indexedUpTo = null;     // the last child with a valid index
    // Of elements only (name is null for every other node):
    this.name = null;            // local name
    this.html = false;           // in the HTML namespace
    this.id = null;              // the id attribute
    this.classes = NO_CLASSES;   // the class attribute's tokens
    this.hooks = false;          // see `describe` in tree.cjs
    this.watches = false;
    this.named = false;
  }
}

const link = object => object[LINK] ?? (object[LINK] = new Link(object));
const objectOf = node => (node === null ? null : node.object);

function childrenChanged(node) {
  node.version++;
  node.indexedUpTo = null;
}

const following = (node, root, skipChildren) => {
  if (!skipChildren && node.first !== null) return node.first;
  do {
    if (node === root) return null;
    if (node.next !== null) return node.next;
    node = node.parent;
  } while (node !== null);
  return null;
};
const lastInclusive = node => { while (node.last !== null) node = node.last; return node; };
const preceding = (node, root) => {
  if (node === root) return null;
  return node.previous !== null ? lastInclusive(node.previous) : node.parent;
};

const PREV = 1, NEXT = 2, PARENT = 3, PRECEDING = 4, FOLLOWING = 5;
/** Like the original, the next result is found before the current one is handed out, so that one may be moved. */
class TreeIterator {
  constructor(root, node, step) { this.root = root; this.node = node; this.step = step; }
  next() {
    const node = this.node;
    if (node === null) return { done: true, value: this.root.object };
    switch (this.step) {
      case PREV: this.node = node.previous; break;
      case NEXT: this.node = node.next; break;
      case PARENT: this.node = node.parent; break;
      case PRECEDING: this.node = preceding(node, this.root); break;
      default: this.node = following(node, this.root, false);
    }
    return { done: false, value: node.object };
  }
  [Symbol.iterator]() { return this; }
}

function collect(node, step, root, options) {
  const array = options?.array ?? [], filter = options?.filter, thisArg = options?.thisArg;
  for (; node !== null; node = step(node, root)) {
    if (filter === undefined || filter.call(thisArg, node.object)) array.push(node.object);
  }
  return array;
}
const upwards = node => node.parent;

class SymbolTree {
  initialize(object) { object[LINK] = new Link(object); return object; }
  hasChildren(object) { return link(object).first !== null; }
  firstChild(object) { return objectOf(link(object).first); }
  lastChild(object) { return objectOf(link(object).last); }
  previousSibling(object) { return objectOf(link(object).previous); }
  nextSibling(object) { return objectOf(link(object).next); }
  parent(object) { return objectOf(link(object).parent); }
  lastInclusiveDescendant(object) { return lastInclusive(link(object)).object; }
  preceding(object, options) { return objectOf(preceding(link(object), options?.root ? link(options.root) : null)); }
  following(object, options) { return objectOf(following(link(object), options?.root ? link(options.root) : null, !!options?.skipChildren)); }
  childrenToArray(parent, options) {
    const array = options?.array ?? [], filter = options?.filter, thisArg = options?.thisArg;
    for (let node = link(parent).first; node !== null; node = node.next) {
      if (filter === undefined || filter.call(thisArg, node.object)) array.push(node.object);
    }
    return array;
  }
  ancestorsToArray(object, options) { return collect(link(object), upwards, null, options); }
  treeToArray(root, options) { const node = link(root); return collect(node, following, node, options); }
  childrenIterator(parent, options) {
    const node = link(parent);
    return options?.reverse ? new TreeIterator(node, node.last, PREV) : new TreeIterator(node, node.first, NEXT);
  }
  previousSiblingsIterator(object) { const node = link(object); return new TreeIterator(node, node.previous, PREV); }
  nextSiblingsIterator(object) { const node = link(object); return new TreeIterator(node, node.next, NEXT); }
  ancestorsIterator(object) { const node = link(object); return new TreeIterator(node, node, PARENT); }
  treeIterator(root, options) {
    const node = link(root);
    return options?.reverse ? new TreeIterator(node, lastInclusive(node), PRECEDING) : new TreeIterator(node, node, FOLLOWING);
  }
  index(child) {
    const node = link(child), parent = node.parent;
    if (parent === null) return -1;
    if (node.indexVersion === parent.version) return node.index;
    let at = parent.first, index = 0;
    if (parent.indexedUpTo !== null) { at = parent.indexedUpTo.next; index = parent.indexedUpTo.index + 1; }
    for (; at !== null; at = at.next, index++) {
      at.index = index; at.indexVersion = parent.version;
      if (at === node) break;
    }
    parent.indexedUpTo = node;
    return index;
  }
  childrenCount(parent) { const { last } = link(parent); return last === null ? 0 : this.index(last.object) + 1; }
  compareTreePosition(left, right) {
    if (left === right) return 0;
    const leftAncestors = [], rightAncestors = [];
    for (let node = link(left); node !== null; node = node.parent) {
      if (node.object === right) return TreePosition.CONTAINS | TreePosition.PRECEDING;
      leftAncestors.push(node);
    }
    for (let node = link(right); node !== null; node = node.parent) {
      if (node.object === left) return TreePosition.CONTAINED_BY | TreePosition.FOLLOWING;
      rightAncestors.push(node);
    }
    let l = leftAncestors.length - 1, r = rightAncestors.length - 1;
    if (leftAncestors[l] !== rightAncestors[r]) return TreePosition.DISCONNECTED;
    while (leftAncestors[l] === rightAncestors[r]) { l--; r--; }
    return this.index(rightAncestors[r].object) < this.index(leftAncestors[l].object) ? TreePosition.PRECEDING : TreePosition.FOLLOWING;
  }
  remove(object) {
    const node = link(object), { parent, previous, next } = node;
    if (parent !== null) {
      if (parent.first === node) parent.first = next;
      if (parent.last === node) parent.last = previous;
    }
    if (previous !== null) previous.next = next;
    if (next !== null) next.previous = previous;
    node.parent = node.previous = node.next = null;
    node.index = node.indexVersion = -1;
    if (parent !== null) childrenChanged(parent);
    return object;
  }
  insertBefore(reference, object) { insert(link(reference).parent, link(reference).previous, link(reference), link(object)); return object; }
  insertAfter(reference, object) { insert(link(reference).parent, link(reference), link(reference).next, link(object)); return object; }
  prependChild(parent, object) { insert(link(parent), null, link(parent).first, link(object)); return object; }
  appendChild(parent, object) { insert(link(parent), link(parent).last, null, link(object)); return object; }
}
function insert(parent, previous, next, node) {
  if (node.parent !== null || node.previous !== null || node.next !== null) throw Error('Given object is already present in this SymbolTree, remove it first');
  // Appending keeps the indexes of the children before it, which makes building a long list of children linear.
  const appended = parent !== null && next === null;
  node.parent = parent; node.previous = previous; node.next = next;
  if (previous !== null) previous.next = node; else if (parent !== null) parent.first = node;
  if (next !== null) next.previous = node; else if (parent !== null) parent.last = node;
  if (parent !== null && !appended) childrenChanged(parent);
}

SymbolTree.TreePosition = TreePosition;
module.exports = SymbolTree;
Object.assign(module.exports, { LINK, NO_CLASSES, following });
