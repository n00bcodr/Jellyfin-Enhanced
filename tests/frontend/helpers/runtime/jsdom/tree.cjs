'use strict';
// Inserting and removing nodes: jsdom's algorithms (living/nodes/Node-impl.js) with the same steps in the same order,
// but walking links once instead of running a generator per question, and leaving out the steps for shadow trees and
// custom elements while neither has been used in this process (state.cjs; Node-impl.js keeps its own code for those).
const { LINK, following } = require('./symbol-tree.cjs');
const state = require('./state.cjs');
const selectors = require('./selectors.cjs');

const ELEMENT = 1, TEXT = 3, CDATA = 4, FRAGMENT = 11;
/** The elements that do something of their own when they enter or leave a document: these keep jsdom's hooks. */
const OWN_HOOKS = new Set(['base', 'frame', 'iframe', 'link', 'script', 'style']);
/** The elements that are told of every descendant that comes or goes. */
const WATCHES_DESCENDANTS = new Set(['form', 'select']);
/** The elements whose name attribute makes them a property of window. */
const NAMED = new Set(['a', 'area', 'embed', 'form', 'frame', 'frameset', 'iframe', 'img', 'object']);
exports.describe = link => {
  link.hooks = link.html && OWN_HOOKS.has(link.name);
  link.watches = link.html && WATCHES_DESCENDANTS.has(link.name);
  link.named = NAMED.has(link.name);
};

let deps;
/** What Node-impl.js, Element-impl.js and others give this module when they load. */
exports.use = more => { deps = { ...deps, ...more }; };

function attach(link) {
  const { object } = link;
  if (link.name === null) { object._attached = true; } else if (link.hooks) { object._attach(); return; } else {
    object._ownerDocument._jeIndex?.add(link);
    if (link.id !== null || link.named) deps.nodeAttachedToDocument(object);
    if (link.id !== null && link.id !== '') deps.attachId(link.id, object, object._ownerDocument);
    object._cachedTagName = null;
    object._attached = true;
  }
  for (let child = link.first; child !== null;) { const { next } = child; attach(child); child = next; }
}
function detach(link) {
  const { object } = link;
  if (link.hooks) { object._detach(); return; }
  if (link.name !== null) object._ownerDocument._jeIndex?.remove(link);
  object._attached = false;
  if (object._ownerDocument._lastFocusedElement === object) object._ownerDocument._lastFocusedElement = null;
  for (let child = link.first; child !== null;) { const { next } = child; detach(child); child = next; }
  if (link.name === null) return;
  if (link.id !== null || link.named) deps.nodeDetachedFromDocument(object);
  if (link.id !== null && link.id !== '') deps.detachId(link.id, object, object._ownerDocument);
}
const within = (link, root) => { while (link !== null && link !== root) link = link.parent; return link !== null; };
/** The nearest form or select at or above `link`; its own hook goes on to the ones above it. */
const watcher = link => { while (link !== null && link.watches !== true) link = link.parent; return link; };

/** Node._insert. */
exports.insert = (parent, nodeImpl, childImpl, suppressObservers) => {
  const tree = deps.domSymbolTree, parentLink = parent[LINK], fragment = nodeImpl.nodeType === FRAGMENT;
  if (childImpl && parent._referencedRanges.size > 0) {
    const count = fragment ? tree.childrenCount(nodeImpl) : 1, index = tree.index(childImpl);
    for (const range of parent._referencedRanges) {
      const { _start, _end } = range;
      if (_start.offset > index) range._setLiveRangeStart(parent, _start.offset + count);
      if (_end.offset > index) range._setLiveRangeEnd(parent, _end.offset + count);
    }
  }
  let nodes;
  if (fragment) {
    nodes = tree.childrenToArray(nodeImpl);
    for (const node of nodes) exports.remove(nodeImpl, node, true);
    deps.queueTreeMutationRecord(nodeImpl, [], nodes, null, null);
  } else nodes = [nodeImpl];
  const previous = childImpl ? tree.previousSibling(childImpl) : tree.lastChild(parent);
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i], type = node.nodeType;
    if (childImpl) tree.insertBefore(childImpl, node); else tree.appendChild(parent, node);
    parent._modified();
    if (type === TEXT || type === CDATA) parent._childTextContentChangeSteps();
    if (parent._attached && nodeImpl._attach) attach(node[LINK]);
    const above = watcher(parentLink);
    if (above !== null) above.object._descendantAdded(parent, node);
    if (state.customElementsUsed) deps.connected(node);
  }
  if (!suppressObservers) deps.queueTreeMutationRecord(parent, nodes, [], previous, childImpl);
};

/** Node._remove. */
exports.remove = (parent, nodeImpl, suppressObservers) => {
  const tree = deps.domSymbolTree, link = nodeImpl[LINK], document = parent._ownerDocument;
  const ranges = state.rangeNodesOf(parent._globalObject);
  if (ranges.size > 0) {
    const index = tree.index(nodeImpl);
    for (const inside of [...ranges]) {
      if (!within(inside[LINK], link)) continue;
      for (const range of [...inside._referencedRanges]) {
        const { _start, _end } = range;
        if (_start.node === inside) range._setLiveRangeStart(parent, index);
        if (_end.node === inside) range._setLiveRangeEnd(parent, index);
      }
    }
    for (const range of parent._referencedRanges) {
      const { _start, _end } = range;
      if (_start.node === parent && _start.offset > index) range._setLiveRangeStart(parent, _start.offset - 1);
      if (_end.node === parent && _end.offset > index) range._setLiveRangeEnd(parent, _end.offset - 1);
    }
  }
  if (document && (document._jeIterators || document._lastFocusedElement === nodeImpl || link.name === 'body' || link.name === 'frameset')) document._runPreRemovingSteps(nodeImpl);
  const previous = link.previous, next = link.next;
  tree.remove(nodeImpl);
  parent._modified();
  if (nodeImpl._attached) detach(link);
  else if (nodeImpl._ownerDocument && nodeImpl._ownerDocument._lastFocusedElement !== null) {
    // A detached element can hold the focus in jsdom; leaving its parent takes it away.
    const focused = nodeImpl._ownerDocument._lastFocusedElement;
    if (focused[LINK] !== undefined && within(focused[LINK], link)) nodeImpl._ownerDocument._lastFocusedElement = null;
  }
  const above = watcher(parent[LINK]);
  if (above !== null) above.object._descendantRemoved(parent, nodeImpl);
  if (state.customElementsUsed && parent.isConnected) deps.disconnected(nodeImpl);
  if (!suppressObservers) deps.queueTreeMutationRecord(parent, [], [nodeImpl], previous === null ? null : previous.object, next === null ? null : next.object);
  if (nodeImpl.nodeType === TEXT) parent._childTextContentChangeSteps();
};

/** Whether any observer is registered at `target` or above it. */
exports.observed = target => {
  let link = target[LINK];
  if (link === undefined) return target._registeredObserverList.length > 0;
  for (; link !== null; link = link.parent) if (link.object._registeredObserverList.length > 0) return true;
  return false;
};
exports.root = node => { let link = node[LINK]; if (link === undefined) return node; while (link.parent !== null) link = link.parent; return link.object; };
exports.within = (ancestor, node) => { const link = node[LINK]; return link === undefined ? ancestor === node : within(link, ancestor[LINK] ?? NaN); };

/**
 * The labels of a control: those below `root` whose control it is, in document order. A page asks this for each of its
 * controls, so all labels are gone through once, and again only after `root` has changed (what jsdom's own lists go by).
 */
exports.labelsOf = (root, control) => {
  // (An element can become a control when its custom element is defined, which changes no version.)
  if (root._jeLabels === undefined || root._jeLabels.version !== root._version || state.customElementsUsed) {
    const of = new Map();
    const indexed = root._attached && root === root._ownerDocument ? selectors.labels(root) : null;
    if (indexed !== null) {
      for (let i = 0; i < indexed.length; i++) {
        const label = indexed[i], labelled = label.control;
        if (of.has(labelled)) of.get(labelled).push(label); else of.set(labelled, [label]);
      }
    } else {
      const start = root[LINK] ?? null;
      for (let link = start; link !== null; link = following(link, start, false)) {
        if (link.name !== 'label' || !link.html) continue;
        const labelled = link.object.control;
        if (of.has(labelled)) of.get(labelled).push(link.object); else of.set(labelled, [link.object]);
      }
    }
    root._jeLabels = { version: root._version, of };
  }
  return root._jeLabels.of.get(control)?.slice() ?? [];
};
/** The first element below `root` (or `root` itself) with this id, or null. */
exports.firstWithId = (root, id) => {
  const start = root[LINK];
  for (let link = start; link !== null; link = following(link, start, false)) if (link.id === id) return link.object;
  return null;
};
/** The radio buttons of a group are inputs, so only inputs are looked at. */
exports.inputs = root => {
  const start = root[LINK], found = [];
  for (let link = start; link !== null; link = following(link, start, false)) if (link.name === 'input') found.push(link.object);
  return found;
};
exports.ELEMENT = ELEMENT;
