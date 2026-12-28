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

/**
 * Tracks active MutationObservers per window so queueMutationRecord can skip mutations of types no observer in the
 * window watches (bit 1: attributes, bit 2: characterData, bit 4: childList).
 */
exports.syncObserver = (globalObject, observer, active, options, target, replaced) => {
  if (!globalObject) return;
  let set = globalObject._jeObservers;
  if (set === undefined) {
    if (!active) return;
    globalObject._jeObservers = set = new Set();
  }
  if (active) {
    set.add(observer);
    if (!replaced && options) {
      let bits = 0;
      if (options.attributes === true) bits |= 1;
      if (options.characterData === true) bits |= 2;
      if (options.childList === true) bits |= 4;
      globalObject._jeObsMask = (globalObject._jeObsMask || 0) | bits;
      if (target && target._globalObject && target._globalObject !== globalObject) target._globalObject._jeObsMask = 7;
      return;
    }
  } else {
    set.delete(observer);
  }
  let mask = 0;
  for (const mo of set) {
    const nodes = mo._nodeList;
    for (let i = 0; i < nodes.length; i++) {
      const list = nodes[i]._registeredObserverList;
      for (let j = 0; j < list.length; j++) {
        if (list[j].observer !== mo) continue;
        const { options: opts } = list[j];
        if (opts.attributes === true) mask |= 1;
        if (opts.characterData === true) mask |= 2;
        if (opts.childList === true) mask |= 4;
        if (nodes[i]._globalObject !== globalObject && nodes[i]._globalObject) nodes[i]._globalObject._jeObsMask = 7;
      }
      if (mask === 7) break;
    }
    if (mask === 7) break;
  }
  globalObject._jeObsMask = mask;
};
