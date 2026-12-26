'use strict';
// State the edited jsdom modules share: the empty collections a node starts with instead of its own (replaced by a real
// one on the first write), and which rarely used DOM features have been used at all in this process. While one has not,
// the steps that only serve it are skipped.
exports.NO_LISTENERS = Object.freeze({ __proto__: null });
exports.NO_LIST = Object.freeze([]);
exports.NO_RANGES = new Set();
exports.NO_RANGES.add = () => { throw new Error('the shared empty set of ranges must not be changed'); };

/** Set once by the first element.attachShadow() or <slot>. */
exports.shadowUsed = false;
/** Set once by the first customElements.define(). */
exports.customElementsUsed = false;
/** Per window, the nodes that a live range starts or ends in. */
const rangeNodes = new WeakMap();
const NOWHERE = new Set();
exports.rangeNodesOf = window => rangeNodes.get(window) ?? NOWHERE;
exports.addRange = (node, range) => {
  if (node._referencedRanges === exports.NO_RANGES) node._referencedRanges = new Set();
  node._referencedRanges.add(range);
  let nodes = rangeNodes.get(node._globalObject);
  if (nodes === undefined) rangeNodes.set(node._globalObject, nodes = new Set());
  nodes.add(node);
};
exports.removeRange = (node, range) => {
  node._referencedRanges.delete(range);
  if (node._referencedRanges.size === 0) rangeNodes.get(node._globalObject)?.delete(node);
};
