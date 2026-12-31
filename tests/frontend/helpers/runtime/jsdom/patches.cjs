'use strict';
// The edits made to jsdom's sources as they are loaded (nothing in node_modules changes). Each entry replaces text that
// must occur exactly once in the named file, so a jsdom that no longer contains it fails to load instead of running
// half patched. What each edit does is in the comment above it; none may change a result a test can see, which
// runtime/jsdom-parity.test.mjs checks against an unpatched jsdom.
const { join } = require('node:path');
/** The path of one of the files beside this one, as a string literal. */
const own = file => JSON.stringify(join(__dirname, file));
/** The names under which edited code reaches the files beside this one; `preamble` imports those a source uses. */
const HELPERS = { jeState: 'state.cjs', jeTree: 'tree.cjs', jeSelectors: 'selectors.cjs', jeParser: 'parser.cjs', jeStyles: 'styles.cjs', jeWindows: 'windows.cjs' };
const preamble = source => Object.keys(HELPERS).filter(name => source.includes(name)).map(name => `const ${name} = require(${own(HELPERS[name])}); `).join('');

module.exports = {
  // The node tree: links instead of a symbol property per node.
  'jsdom/lib/jsdom/living/helpers/internal-constants.js': [
    ['require("symbol-tree")', `require(${own('symbol-tree.cjs')})`],
    ['exports.domSymbolTree = new SymbolTree("DOM SymbolTree");', `exports.domSymbolTree = new SymbolTree("DOM SymbolTree");\nrequire(${own('selectors.cjs')}).useTree(exports.domSymbolTree);`],
  ],
  'jsdom/lib/jsdom/utils.js': [['require("symbol-tree")', `require(${own('symbol-tree.cjs')})`]],

  'jsdom/lib/jsdom/living/nodes/Element-impl.js': [
    ['const { addNwsapi } = require("../helpers/selectors");', `const { addNwsapi } = require("../helpers/selectors");
const { LINK, NO_CLASSES } = require(${own('symbol-tree.cjs')});
const jeTokens = new Map();
/** The tokens of a class attribute. */
function tokensOf(value) {
  if (value === null || value === "") return NO_CLASSES;
  let tokens = jeTokens.get(value);
  if (tokens === undefined) {
    if (jeTokens.size > 50000) jeTokens.clear();
    jeTokens.set(value, tokens = value.split(/\\s+/).filter(Boolean));
  }
  return tokens;
}`],
    // The link knows the element's name from the start, and its id and classes from every attribute change on.
    ['    this._cachedTagName = null;\n  }\n\n  _attach() {', `    this._cachedTagName = null;
    const link = this[LINK];
    link.name = this._localName;
    link.html = this._namespaceURI === HTML_NS;
    jeTree.describe(link);
  }

  _attach() {`],
    ['  _attrModified(name, value, oldValue) {', `  _attrModified(name, value, oldValue) {
    this._jeAttrVer = (this._jeAttrVer || 0) + 1;
    const index = this._attached ? this._ownerDocument._jeIndex : undefined;
    if (name === "class") {
      const link = this[LINK], before = link.classes;
      link.classes = tokensOf(this.getAttributeNS(null, "class"));
      if (index !== undefined && before !== link.classes) index.classesChanged(link, before);
    } else if (name === "id") this[LINK].id = this.getAttributeNS(null, "id");
    if (index !== undefined) index.attributeChanged(this[LINK], name, oldValue);`],
    ['    this._ceReactionQueue = [];', '    this._ceReactionQueue = jeState.NO_LIST;'],
    ['    // Used for caching.\n    this._attributesByNameMap = new Map();\n', ''],
    ['class ElementImpl extends NodeImpl {', `jeTree.use({ attachId, detachId, nodeAttachedToDocument: namedPropertiesWindow.nodeAttachedToDocument, nodeDetachedFromDocument: namedPropertiesWindow.nodeDetachedFromDocument });\nclass ElementImpl extends NodeImpl {`],
    ['    this._cachedTagName = null;\n    super._attach();', '    this._cachedTagName = null;\n    this._ownerDocument._jeIndex?.add(this[LINK]);\n    super._attach();'],
    ['  _detach() {\n    super._detach();', '  _detach() {\n    this._ownerDocument._jeIndex?.remove(this[LINK]);\n    super._detach();'],
    ['  closest(selectors) {\n', `  closest(selectors) {
    const fast = jeSelectors.closest(this, selectors);
    if (fast !== undefined) return fast;
`],
    ['ElementImpl.prototype.matches = function (selectors) {\n', `ElementImpl.prototype.matches = function (selectors) {
  const fast = jeSelectors.matches(this, selectors);
  if (fast !== null) return fast;
`],
  ],
  'jsdom/lib/jsdom/living/nodes/ParentNode-impl.js': [
    ['const { addNwsapi } = require("../helpers/selectors");', `const { addNwsapi } = require("../helpers/selectors");`],
    ['      return null;\n    }\n    const matcher = addNwsapi(this);', `      return null;
    }
    const fast = jeSelectors.select(this, selectors, false);
    if (fast !== null) return fast.length === 0 ? null : fast[0];
    const matcher = addNwsapi(this);`],
    ['{ nodes: [] });\n    }\n', `{ nodes: [] });
    }
    const fast = jeSelectors.select(this, selectors, true);
    if (fast !== null) return NodeList.createImpl(this._globalObject, [], { nodes: fast });
`],
  ],
  'jsdom/lib/jsdom/living/helpers/selectors.js': [
    ['exports.matchesDontThrow = (elImpl, selector) => {\n', `exports.matchesDontThrow = (elImpl, selector) => {
  if (typeof selector === "string") {
    const fast = jeSelectors.styles(elImpl, selector);
    if (fast !== null) return fast;
  }
`],
  ],

  // Live collections bring themselves up to date whenever they are read, so they need not be on every change.
  'jsdom/lib/jsdom/living/nodes/HTMLCollection-impl.js': [['    this._globalObject = globalObject;\n\n    this._update();\n', '    this._globalObject = globalObject;\n']],
  'jsdom/lib/jsdom/living/nodes/NodeList-impl.js': [['      this._query = privateData.query;\n      this._update();\n', '      this._query = privateData.query;\n']],
  'jsdom/lib/jsdom/living/nodes/Node-impl.js': [
    [`    this._version++;
    for (const ancestor of domSymbolTree.ancestorsIterator(this)) {
      ancestor._version++;
    }

    if (this._childrenList) {
      this._childrenList._update();
    }
    if (this._childNodesList) {
      this._childNodesList._update();
    }
    this._clearMemoizedQueries();
`, `    this._version++;
    for (let link = this[LINK]; link !== null; link = link.parent) {
      const node = link.object;
      node._version++;
      if (node._memoizedQueries !== NO_QUERIES) node._memoizedQueries = NO_QUERIES;
    }
`],
    // A node starts with shared empty collections (state.cjs) and, if it can never be in a tree, without a link.
    ['    domSymbolTree.initialize(this);\n', '    if (this._jeOutsideTree !== true) domSymbolTree.initialize(this);\n'],
    ['    this._memoizedQueries = {};\n    this._registeredObserverList = [];\n    this._referencedRanges = new Set();\n', '    this._memoizedQueries = NO_QUERIES;\n    this._registeredObserverList = jeState.NO_LIST;\n    this._referencedRanges = jeState.NO_RANGES;\n'],
    ['  _insert(nodeImpl, childImpl, suppressObservers) {\n', '  _insert(nodeImpl, childImpl, suppressObservers) {\n    if (!jeState.shadowUsed) return jeTree.insert(this, nodeImpl, childImpl, suppressObservers);\n'],
    ['  _remove(nodeImpl, suppressObservers) {\n', '  _remove(nodeImpl, suppressObservers) {\n    if (!jeState.shadowUsed) return jeTree.remove(this, nodeImpl, suppressObservers);\n'],
    [`function isHostInclusiveAncestor(nodeImplA, nodeImplB) {
  for (const ancestor of domSymbolTree.ancestorsIterator(nodeImplB)) {
    if (ancestor === nodeImplA) {
      return true;
    }
  }
`, `function isHostInclusiveAncestor(nodeImplA, nodeImplB) {
  if (jeTree.within(nodeImplA, nodeImplB)) return true;
`],
    ['function nodeEquals(a, b) {', `const { LINK } = require(${own('symbol-tree.cjs')});\nconst { NO_QUERIES } = require("../../utils");\njeTree.use({
  domSymbolTree, queueTreeMutationRecord,
  connected(node) {
    if (!node.isConnected) return;
    for (const each of shadowIncludingInclusiveDescendantsIterator(node)) {
      if (each._ceState === "custom") enqueueCECallbackReaction(each, "connectedCallback", []); else tryUpgradeElement(each);
    }
  },
  disconnected(node) {
    for (const each of shadowIncludingInclusiveDescendantsIterator(node)) if (each._ceState === "custom") enqueueCECallbackReaction(each, "disconnectedCallback", []);
  }
});\nfunction nodeEquals(a, b) {`],
  ],
};

// ---- parsing and moving nodes (parser.cjs, tree.cjs) ----
Object.assign(module.exports, {
  'jsdom/lib/jsdom/browser/parser/html.js': [
    ['class JSDOMParse5Adapter {', `jeParser.use({
  createElement, DocumentFragment, Text, Comment,
  get HTMLElement() {   // not there yet while this file loads
    const value = require("../../living/nodes/HTMLElement-impl").implementation;
    Object.defineProperty(this, "HTMLElement", { value });
    return value;
  },
  queueMutationObserverMicrotask: require("../../living/helpers/mutation-observers").queueMutationObserverMicrotask
});
class JSDOMParse5Adapter {`],
    ['    contextElement._ownerDocument;\n\n  const config', '    contextElement._ownerDocument;\n\n  const jeFragment = jeParser.fragment(parse5, markup, contextElement, ownerDocument);\n  if (jeFragment !== null) return jeFragment;\n\n  const config'],
    ['  return parse5.parse(markup, config);', '  if (jeParser.document(parse5, markup, ownerDocument, config.treeAdapter)) return ownerDocument;\n  return parse5.parse(markup, config);'],
  ],
  'jsdom/lib/jsdom/living/helpers/mutation-observers.js': [
    ['const { domSymbolTree } = require("./internal-constants");', `const { domSymbolTree } = require("./internal-constants");\nconst { LINK: jeLink } = require(${own('symbol-tree.cjs')});`],
    [`  const interestedObservers = new Map();

  const nodes = domSymbolTree.ancestorsToArray(target);

  for (const node of nodes) {
    for (const registered of node._registeredObserverList) {
      const { options, observer: mo } = registered;

      if (
        !(node !== target && options.subtree === false) &&
        !(type === MUTATION_TYPE.ATTRIBUTES && options.attributes !== true) &&
        !(type === MUTATION_TYPE.ATTRIBUTES && options.attributeFilter &&
          !options.attributeFilter.some(value => value === name || value === namespace)) &&
        !(type === MUTATION_TYPE.CHARACTER_DATA && options.characterData !== true) &&
        !(type === MUTATION_TYPE.CHILD_LIST && options.childList === false)
      ) {
        if (!interestedObservers.has(mo)) {
          interestedObservers.set(mo, null);
        }

        if (
          (type === MUTATION_TYPE.ATTRIBUTES && options.attributeOldValue === true) ||
          (type === MUTATION_TYPE.CHARACTER_DATA && options.characterDataOldValue === true)
        ) {
          interestedObservers.set(mo, oldValue);
        }
      }
    }
  }

  for (const [observer, mappedOldValue] of interestedObservers.entries()) {`, `  const jeBit = type === MUTATION_TYPE.ATTRIBUTES ? 1 : type === MUTATION_TYPE.CHILD_LIST ? 4 : 2;
  if (((target._globalObject._jeObsMask || 0) & jeBit) === 0) { queueMutationObserverMicrotask(); return; }
  let interestedObservers = null;
  const link = target[jeLink];
  const visit = node => {
    const list = node._registeredObserverList;
    for (let i = 0; i < list.length; i++) {
      const { options, observer: mo } = list[i];
      if (
        !(node !== target && options.subtree === false) &&
        !(type === MUTATION_TYPE.ATTRIBUTES && options.attributes !== true) &&
        !(type === MUTATION_TYPE.ATTRIBUTES && options.attributeFilter &&
          !options.attributeFilter.some(value => value === name || value === namespace)) &&
        !(type === MUTATION_TYPE.CHARACTER_DATA && options.characterData !== true) &&
        !(type === MUTATION_TYPE.CHILD_LIST && options.childList === false)
      ) {
        if (interestedObservers === null) interestedObservers = new Map();
        if (!interestedObservers.has(mo)) interestedObservers.set(mo, null);
        if (
          (type === MUTATION_TYPE.ATTRIBUTES && options.attributeOldValue === true) ||
          (type === MUTATION_TYPE.CHARACTER_DATA && options.characterDataOldValue === true)
        ) {
          interestedObservers.set(mo, oldValue);
        }
      }
    }
  };
  if (link !== undefined) {
    for (let cur = link; cur !== null; cur = cur.parent) if (cur.object._registeredObserverList.length > 0) visit(cur.object);
  } else if (target._registeredObserverList.length > 0) {
    visit(target);
  }
  if (interestedObservers === null) { queueMutationObserverMicrotask(); return; }

  for (const [observer, mappedOldValue] of interestedObservers.entries()) {`],
  ],
  'jsdom/lib/jsdom/living/helpers/node.js': [
    ['  while (domSymbolTree.parent(node)) {\n    node = domSymbolTree.parent(node);\n  }\n\n  return node;', `  return jeTree.root(node);`],
  ],
  'jsdom/lib/jsdom/living/nodes/Document-impl.js': [
    ['    this._workingNodeIterators.add(nodeIterator);', '    this._jeIterators = true;\n    this._workingNodeIterators.add(nodeIterator);'],
    // Nodes of another window: its ranges are not looked up from here, so jsdom's own steps take over.
    ['    if (oldDocument !== newDocument) {\n', `    if (oldDocument !== newDocument) {\n      if (oldDocument && oldDocument._globalObject !== newDocument._globalObject) jeState.shadowUsed = true;\n`],
  ],
  // The control of a label and the labels of a control: only labels, and ids already known, instead of every node.
  'jsdom/lib/jsdom/living/nodes/HTMLLabelElement-impl.js': [
    [`      for (const descendant of domSymbolTree.treeIterator(root)) {
        if (descendant.nodeType === NODE_TYPE.ELEMENT_NODE &&
          descendant.getAttributeNS(null, "id") === forValue) {
          return isLabelable(descendant) ? descendant : null;
        }
      }
      return null;`, `      const known = root._attached && root.nodeType === NODE_TYPE.DOCUMENT_NODE ? root._ids[forValue] ?? [] : null;
      const found = known !== null && known.length < 2 ? known[0] ?? null : jeTree.firstWithId(root, forValue);
      return found !== null && isLabelable(found) ? found : null;`],
  ],
  'jsdom/lib/jsdom/living/helpers/form-controls.js': [
    [`        const nodes = [];
        for (const descendant of domSymbolTree.treeIterator(root)) {
          if (descendant.control === labelable) {
            nodes.push(descendant);
          }
        }
        return nodes;`, '        return jeTree.labelsOf(root, labelable);'],
  ],
});

// ---- nodes: nothing allocated before it is needed (state.cjs) ----
Object.assign(module.exports, {
  'jsdom/lib/jsdom/living/events/EventTarget-impl.js': [
    ['    this._globalObject = globalObject;\n    this._eventListeners = Object.create(null);', '    this._globalObject = globalObject;\n    this._eventListeners = jeState.NO_LISTENERS;'],
    ['class EventTargetImpl {', `class EventTargetImpl {`],
    ['    if (!this._eventListeners[type]) {\n      this._eventListeners[type] = [];', '    if (this._eventListeners === jeState.NO_LISTENERS) this._eventListeners = Object.create(null);\n    if (!this._eventListeners[type]) {\n      this._eventListeners[type] = [];'],
  ],
  'jsdom/lib/jsdom/living/mutation-observer/MutationObserver-impl.js': [
    ['    this._callback = callback;', '    this._globalObject = globalObject;\n    this._callback = callback;'],
    ['      target._registeredObserverList.push({', '      if (Object.isFrozen(target._registeredObserverList)) target._registeredObserverList = [];\n      target._registeredObserverList.push({'],
    ['      this._nodeList.push(target);\n    }\n  }', '      this._nodeList.push(target);\n    }\n    jeState.syncObserver(this._globalObject, this, true, options, target, Boolean(existingRegisteredObserver));\n  }'],
    ['    this._recordQueue = [];\n  }', '    this._recordQueue = [];\n    jeState.syncObserver(this._globalObject, this, false);\n  }'],
  ],
  'jsdom/lib/jsdom/living/range/Range-impl.js': [
    ['      this._start.node._referencedRanges.delete(this);', `      jeState.removeRange(this._start.node, this);`],
    ['      this._end.node._referencedRanges.delete(this);', `      jeState.removeRange(this._end.node, this);`],
    ...['start', 'end'].map(side => [`    if (!node._referencedRanges.has(this)) {
      node._referencedRanges.add(this);
    }

    this._${side} = {`, `    if (!node._referencedRanges.has(this)) {
      jeState.addRange(node, this);
    }

    this._${side} = {`]),
  ],
  'jsdom/lib/jsdom/living/helpers/custom-elements.js': [
    ['  element._ceReactionQueue.push({\n    type: "callback",', '  if (Object.isFrozen(element._ceReactionQueue)) element._ceReactionQueue = [];\n  element._ceReactionQueue.push({\n    type: "callback",'],
    ['  element._ceReactionQueue.push({\n    type: "upgrade",', '  if (Object.isFrozen(element._ceReactionQueue)) element._ceReactionQueue = [];\n  element._ceReactionQueue.push({\n    type: "upgrade",'],
    ['function lookupCEDefinition(document, namespace, localName, isValue) {\n', `function lookupCEDefinition(document, namespace, localName, isValue) {\n  if (!jeState.customElementsUsed) return null;\n`],
  ],
  'jsdom/lib/jsdom/living/custom-elements/CustomElementRegistry-impl.js': [
    ['    this._customElementDefinitions.push(definition);', `    jeState.customElementsUsed = true;\n    this._customElementDefinitions.push(definition);`],
  ],
  'jsdom/lib/jsdom/living/nodes/ShadowRoot-impl.js': [['    const { mode } = privateData;', `    jeState.shadowUsed = true;\n    const { mode } = privateData;`]],
  'jsdom/lib/jsdom/living/nodes/HTMLSlotElement-impl.js': [['    this._assignedNodes = [];', `    this._assignedNodes = [];\n    jeState.shadowUsed = true;`]],
  'jsdom/lib/jsdom/living/nodes/GlobalEventHandlers-impl.js': [
    ['    this._registeredHandlers = new Set();\n    this._eventHandlers = Object.create(null);', `    this._registeredHandlers = null;\n    this._eventHandlers = jeState.NO_LISTENERS;`],
    ['    if (!target._registeredHandlers.has(event) && handler !== null) {', '    if (target._registeredHandlers === null) { target._registeredHandlers = new Set(); target._eventHandlers = Object.create(null); }\n    if (!target._registeredHandlers.has(event) && handler !== null) {'],
  ],
  // element.style: most elements are never asked for it, and its attribute need not be parsed before.
  'jsdom/lib/jsdom/living/nodes/ElementCSSInlineStyle-impl.js': [
    ['    this._style = new cssstyle', '    this._jeStyle = null;\n    this._jeStyleText = undefined;\n  }\n  get _style() {\n    if (this._jeStyle !== null) return this._jeStyle;\n    this._jeStyle = new cssstyle'],
    ['    });\n  }\n  get style() {', `    });
    if (this._jeStyleText !== undefined) {
      const outer = this._settingCssText;
      this._settingCssText = true;
      this._jeStyle.cssText = this._jeStyleText;
      this._settingCssText = outer;
    }
    return this._jeStyle;
  }
  get style() {`],
  ],
  ...Object.fromEntries(['HTMLElement', 'SVGElement'].map(name => [`jsdom/lib/jsdom/living/nodes/${name}-impl.js`, [
    ['    if (name === "style" && value !== oldValue && !this._settingCssText) {\n', '    if (name === "style" && value !== oldValue && this._jeStyle === null) {\n      this._jeStyleText = value;\n    } else if (name === "style" && value !== oldValue && !this._settingCssText) {\n'],
  ]])),
  'jsdom/lib/jsdom/living/helpers/strings.js': [
    ['exports.asciiLowercase = s => {\n', 'exports.asciiLowercase = s => {\n  if (!/[A-Z]/.test(s)) return s;\n'],
    ['exports.asciiUppercase = s => {\n', 'exports.asciiUppercase = s => {\n  if (!/[a-z]/.test(s)) return s;\n'],
  ],
  // element.dataset.name: the attributes' names in camel case are kept, and read without the public collection.
  'jsdom/lib/jsdom/living/nodes/DOMStringMap-impl.js': [
    [`    const { attributes } = this._element;
    for (let i = 0; i < attributes.length; i++) {
      const attr = attributes.item(i);
      const matches = dataAttrRe.exec(attr.localName);
      if (matches && attrCamelCase(matches[1]) === name) {
        return attr.value;
      }
    }
`, `    const attributes = this._element._attributeList;
    for (let i = 0; i < attributes.length; i++) if (jeDataName(attributes[i]._localName) === name) return attributes[i]._value;
`],
    ['function attrSnakeCase(name) {', `const jeNames = new Map();
/** The dataset name of an attribute, or null when it has none. */
function jeDataName(attribute) {
  let name = jeNames.get(attribute);
  if (name === undefined) {
    const matches = dataAttrRe.exec(attribute);
    if (jeNames.size > 10000) jeNames.clear();
    jeNames.set(attribute, name = matches ? attrCamelCase(matches[1]) : null);
  }
  return name;
}

function attrSnakeCase(name) {`],
  ],
  // A stylesheet's text is parsed once; every document gets a lazy copy-on-write shell sharing its rule index.
  'jsdom/lib/jsdom/living/helpers/stylesheets.js': [
    ['sheet = cssom.parse(sheetText);', 'sheet = jeStyles.parseSheet(sheetText, cssom);'],
    ['scanForImportRules(elementImpl, sheet.cssRules, baseURL);', 'if (jeStyles.hasImports(sheet)) scanForImportRules(elementImpl, sheet.cssRules, baseURL);'],
  ],
  // Computed styles: the result of a list of declarations, or of a value's text, is worked out once, and stylesheet rules are indexed by rightmost key.
  'jsdom/lib/jsdom/living/helpers/style-rules.js': [
    ['  function handleSheet(sheet) {\n    forEach.call(sheet.cssRules, rule => {', `  function handleSheet(sheet) {\n    if (jeStyles.forEachMatchingRule(sheet, elementImpl, matches, handleRule)) return;\n    forEach.call(sheet.cssRules, rule => {`],
    ['  const declaration = new CSSStyleDeclaration();\n\n  function handleProperty', `  const blocks = [];
  forEachMatchingSheetRuleOfElement(elementImpl, rule => { blocks.push(rule.style); });
  const inline = jeStyles.inlineStyle(elementImpl);
  if (inline !== null) blocks.push(inline);
  const jeKey = jeStyles.keyOf(blocks), jeKnown = jeStyles.cascaded.get(jeKey);
  if (jeKnown !== undefined) {
    styleCache.set(elementImpl, jeKnown);
    return jeKnown;
  }
  const declaration = new CSSStyleDeclaration();
  jeStyles.cascaded.set(jeKey, declaration);

  function handleProperty`],
    [`  forEachMatchingSheetRuleOfElement(elementImpl, rule => {
    forEach.call(rule.style, property => {
      handleProperty(rule.style, property);
    });
  });

  forEach.call(elementImpl.style, property => {
    handleProperty(elementImpl.style, property);
  });
`, `  for (const style of blocks) forEach.call(style, property => { handleProperty(style, property); });
`],
  ],
  'cssstyle/lib/parsers.js': [['exports.splitValue = splitValue;', `exports.splitValue = splitValue;
for (const name of ["parseNumber", "parseLength", "parsePercent", "parseMeasurement", "parseAngle", "parseColor", "isValidColor"]) exports[name] = require(${own('styles.cjs')}).remembered(exports[name]);`]],
  // An inline style tells its element of a change; whether there is one shows without writing the whole text twice.
  'cssstyle/lib/CSSStyleDeclaration.js': [
    [`      let originalText = "";
      if (typeof this._onChange === "function") {
        originalText = this.cssText;
      }
      if (this._values.has(property)) {
        const index = Array.prototype.indexOf.call(this, property);
`, `      const jeBefore = this._values.get(property), jeImportant = this._priorities.get(property) === "important";
      let jeChanged = jeBefore === undefined || jeBefore !== val || jeImportant !== (priority === "important");
      if (this._values.has(property)) {
        const index = Array.prototype.indexOf.call(this, property);
        if (index < 0) jeChanged = true;
`],
    [`        this.cssText !== originalText &&
        !this._setInProgress
`, `        jeChanged && !this._setInProgress
`],
  ],
  // Attributes: an element has a few, so a map by name beside the list costs more than it saves.
  'jsdom/lib/jsdom/living/attributes/Attr-impl.js': [
    ['    this._localName = privateData.localName;\n', `    this._localName = privateData.localName;
    this._jeName = this._namespacePrefix === null ? this._localName : this._namespacePrefix + ":" + this._localName;\n`],
    ['    // https://dom.spec.whatwg.org/#concept-attribute-qualified-name\n', '    return this._jeName;\n'],
    ['    this.specified = true;\n  }\n', '    this.specified = true;\n  }\n\n  get _jeOutsideTree() { return true; }\n'],
  ],
  'jsdom/lib/jsdom/living/attributes.js': [
    ['  return element._attributesByNameMap.has(name);', '  return firstNamed(element, name) !== null;'],
    ['exports.hasAttribute = function (element, A) {', `function firstNamed(element, name) {
  const list = element._attributeList;
  for (let i = 0; i < list.length; ++i) if (list[i]._jeName === name) return list[i];
  return null;
}
exports.hasAttribute = function (element, A) {`],
    [`  const cache = element._attributesByNameMap;
  let entry = cache.get(name);
  if (!entry) {
    entry = [];
    cache.set(name, entry);
  }
  entry.push(attribute);
`, ''],
    [`      const cache = element._attributesByNameMap;
      const entry = cache.get(name);
      entry.splice(entry.indexOf(attribute), 1);
      if (entry.length === 0) {
        cache.delete(name);
      }
`, ''],
    [`      const cache = element._attributesByNameMap;
      let entry = cache.get(name);
      if (!entry) {
        entry = [];
        cache.set(name, entry);
      }
      entry.splice(entry.indexOf(oldAttr), 1, newAttr);
`, ''],
    [`  const cache = element._attributesByNameMap;
  const entry = cache.get(name);
  if (!entry) {
    return null;
  }

  return entry[0];
`, '  return firstNamed(element, name);\n'],
  ],
  'jsdom/lib/jsdom/living/nodes/HTMLInputElement-impl.js': [
    ['  _attrModified(name, value, oldVal) {\n    const wrapper = idlUtils.wrapperForImpl(this);', '  _attrModified(name, value, oldVal) {\n    const wrapper = name === "value" || name === "checked" ? idlUtils.wrapperForImpl(this) : null;'],
    ['    const descendants = domSymbolTree.treeIterator(root);', `    const descendants = jeSelectors.inputs(root) ?? jeTree.inputs(root);`],
    ['  get _radioButtonGroupRoot() {\n', '  get _radioButtonGroupRoot() {\n    if (this.type !== "radio") return null;\n'],
  ],
  // Whether a node's name attribute makes it a property of window depends on what it is, not on where it is.
  'jsdom/lib/jsdom/living/named-properties-window.js': [
    [`  if ("contentWindow" in element && !hasOwnProp.call(element, "contentWindow")) {
    return true;
  }
`, ''],
    ['    case "frameset":\n', '    case "frameset":\n    case "iframe":\n    case "frame":\n'],
  ],
});

// ---- windows: interface classes on demand (windows.cjs) ----
Object.assign(module.exports, {
  'jsdom/lib/jsdom/living/interfaces.js': [
    [`  for (const generatedInterface of Object.values(generatedInterfaces)) {
    generatedInterface.install(window, globalNames);
  }
`, `  require("./generated/utils").initCtorRegistry(window);
  jeWindows.installInterfaces(window);
`],
    ['function install(window, name, interfaceConstructor) {', `jeWindows.useInterfaces(generatedInterfaces);\nfunction install(window, name, interfaceConstructor) {`],
    ['  xpath(window);\n', '  jeWindows.lazyXPath(window, xpath);\n'],
    // windows.cjs does this when DOMException is installed.
    ['  Object.setPrototypeOf(window.DOMException.prototype, window.Error.prototype);\n', ''],
  ],
  'jsdom/lib/jsdom/living/generated/utils.js': [
    ['  const ctorRegistry = Object.create(null);\n', `  const ctorRegistry = jeWindows.createRegistry(globalObject);\n`],
    [`  try {
    ctorRegistry["%AsyncIteratorPrototype%"] =`, `  Object.defineProperty(ctorRegistry, "%AsyncIteratorPrototype%", { configurable: true, enumerable: true, get() { let ctorRegistry = {};
  try {
    ctorRegistry["%AsyncIteratorPrototype%"] =`],
    [`    ctorRegistry["%AsyncIteratorPrototype%"] = AsyncIteratorPrototype;
  }
`, `    ctorRegistry["%AsyncIteratorPrototype%"] = AsyncIteratorPrototype;
  }
  return ctorRegistry["%AsyncIteratorPrototype%"];
  } });
`],
    ['const ctorRegistrySymbol = Symbol.for("[webidl2js] constructor registry");', `const ctorRegistrySymbol = Symbol.for("[webidl2js] constructor registry");\njeWindows.registrySymbol = ctorRegistrySymbol;`],
    // A node's wrapper is made when a script first gets hold of the node (`lazily` below).
    [`function wrapperForImpl(impl) {
  return impl ? impl[wrapperSymbol] : null;
}`, `const makeWrapperSymbol = Symbol("je make wrapper");
function wrapperForImpl(impl) {
  if (!impl) return null;
  const wrapper = impl[wrapperSymbol];
  if (wrapper !== undefined) return wrapper;
  const make = impl[makeWrapperSymbol];
  return make === undefined ? undefined : make(impl);
}`],
    ['module.exports = exports = {', 'module.exports = exports = {\n  makeWrapperSymbol,'],
  ],
  // Every window has an address, usually the same one: its parts are kept, and each caller gets a copy.
  'whatwg-url/lib/url-state-machine.js': [
    ['module.exports.basicURLParse = function (input, options) {\n  if (options === undefined) {\n    options = {};\n  }\n', `const jeParsed = new Map();
const jeCopy = url => url && { ...url, host: Array.isArray(url.host) ? [...url.host] : url.host, path: Array.isArray(url.path) ? [...url.path] : url.path };
module.exports.basicURLParse = function (input, options) {
  if (options === undefined) {
    options = {};
  }
  if (typeof input === "string" && !options.baseURL && !options.encodingOverride && !options.url && !options.stateOverride) {
    if (!jeParsed.has(input)) {
      if (jeParsed.size > 5000) jeParsed.clear();
      const usm = new URLStateMachine(input);
      jeParsed.set(input, usm.failure ? null : usm.url);
    }
    return jeCopy(jeParsed.get(input));
  }
`],
  ],

  'jsdom/lib/jsdom/browser/Window.js': [
    ['    const declaration = new CSSStyleDeclaration();\n    const { forEach } = Array.prototype;\n\n    const elementDeclaration = getDeclarationForElement(elt);\n', `    const { forEach } = Array.prototype;

    const elementDeclaration = getDeclarationForElement(elt);
    const jeResolved = Object.keys(propertiesWithResolvedValueImplemented).map(property => [property, getResolvedValue(elt, property)]);
    return jeStyles.completed(elementDeclaration, jeResolved, CSSStyleDeclaration, () => {
    const declaration = new CSSStyleDeclaration();
`],
    [`    const declarations = Object.keys(propertiesWithResolvedValueImplemented);
    forEach.call(declarations, property => {
      declaration.setProperty(property, getResolvedValue(elt, property));
    });

    return declaration;
`, `    for (const [property, value] of jeResolved) declaration.setProperty(property, value);

    return declaration;
    });
`],
    [`    for (const [globalName, globalPropDesc] of jsGlobalEntriesToInstall) {
      const propDesc = { ...globalPropDesc, value: vm.runInContext(globalName, window) };`, `    const jeValues = jeGlobals.runInContext(window);
    let jeAt = 0;
    for (const [globalName, globalPropDesc] of jsGlobalEntriesToInstall) {
      const propDesc = { ...globalPropDesc, value: jeValues[jeAt++] };`],
    ['  const window = {};\n', '  const window = jeWindows.empty();\n'],
    // What few pages look at is made when the page first reads it.
    ...['locationbar', 'menubar', 'personalbar', 'scrollbars', 'statusbar', 'toolbar'].map(name => [`  const ${name} = BarProp.create(window);`, `  const ${name} = jeWindows.once(() => BarProp.create(window));`]),
    ['  const external = External.create(window);', '  const external = jeWindows.once(() => External.create(window));'],
    ['  const navigator = Navigator.create(window, [], { userAgent: window._resourceLoader._userAgent });', `  const jeAgent = { userAgent: window._resourceLoader._userAgent };
  const navigator = jeWindows.once(() => Navigator.create(window, [], jeAgent));`],
    ['  const performanceImpl = Performance.create(window, [], {', '  const performanceImpl = jeWindows.once(() => Performance.create(window, [], {'],
    ['    nowAtTimeOrigin: windowInitialized\n  });\n  const screen = Screen.create(window);\n  const crypto = Crypto.create(window);', `    nowAtTimeOrigin: windowInitialized
  }));
  const screen = jeWindows.once(() => Screen.create(window));
  const crypto = jeWindows.once(() => Crypto.create(window));`],
    ...['external', 'navigator', 'locationbar', 'menubar', 'personalbar', 'scrollbars', 'statusbar', 'toolbar', 'performanceImpl', 'screen', 'crypto'].map(name => [`      return ${name};\n`, `      return ${name}();\n`]),
    // `window` in that function is now a variable of the module, which the shared accessors set (windows.cjs).
    ['function installEventHandlers(window) {', `let window = null;
const installEventHandlers = jeWindows.handlers(value => { window = value; }, jeInstallEventHandlers);
function jeInstallEventHandlers() {`],
    ['exports.createWindow = options => {', 'const jeGlobals = new vm.Script(`[${jsGlobalEntriesToInstall.map(([name]) => name).join()}]`);\nexports.createWindow = options => {'],
    ...['Option', 'Image', 'Audio'].flatMap(name => [
      [`  function ${name}(`, `  jeWindows.lazyConstructor(window, "${name}", () => {\n  function ${name}(`],
      [`  Object.defineProperty(window, "${name}", {
    value: ${name},
    configurable: true,
    enumerable: false,
    writable: true
  });`, `  return ${name};\n  });`],
    ]),
  ],
});
/** The Node interfaces, whose wrappers are made on demand. (Not those that define properties of their own on one.) */
const lazily = /\/(?:HTML\w*Element|SVG\w*Element|Element|Text|Comment|CDATASection|ProcessingInstruction|Attr|DocumentFragment|DocumentType)\.js$/;
/** The generated interface files all have the same shape, so they share these edits. */
module.exports.preamble = preamble;
module.exports.generated = (source, name) => {
  if (!source.includes('const interfaceName = ')) return source;     // a dictionary, an enumeration or a callback
  const replace = (from, to) => {
    const replaced = source.replace(from, to);
    if (replaced === source) throw new Error(`tests/frontend/helpers/runtime/jsdom/patches.cjs: ${name} no longer contains ${from}`);
    source = replaced;
  };
  source = source.replace(/^(  class \w+ extends )globalObject\.(\w+) \{$/m, '$1ctorRegistry["$2"] {');
  replace(/  Object\.defineProperty\(globalObject, interfaceName, \{\n    configurable: true,\n    writable: true,\n    value: (\w+)\n  \}\);/, `  jeWindows.expose(globalObject, interfaceName, $1);`);
  if (!lazily.test(name)) return source;
  replace('exports.setup = (wrapper, globalObject, constructorArgs = [], privateData = {}) => {\n  privateData.wrapper = wrapper;\n', `exports.setup = (wrapper, globalObject, constructorArgs = [], privateData = {}, made = null) => {\n`);
  source = source.replace('    value: new Impl.implementation(globalObject, constructorArgs, privateData),', '    value: made ?? new Impl.implementation(globalObject, constructorArgs, privateData),');
  replace(/exports\.createImpl = \(globalObject, constructorArgs, privateData\) => \{[^]*?\n\};/, `const jeWrap = impl => exports.setup(makeWrapper(impl._globalObject), impl._globalObject, undefined, undefined, impl);
let jeReady = false;
exports.createImpl = (globalObject, constructorArgs, privateData) => {
  if (!jeReady) { jeReady = true; Impl.implementation.prototype[utils.makeWrapperSymbol] = jeWrap; }
  return new Impl.implementation(globalObject, constructorArgs, privateData);
};`);
  return source;
};

module.exports['jsdom/lib/jsdom/utils.js'].push(
  [`  const keys = Reflect.ownKeys(source);
  for (let i = 0; i < keys.length; ++i) {
    if (keys[i] in target) {
      continue;
    }

    Object.defineProperty(target, keys[i], Object.getOwnPropertyDescriptor(source, keys[i]));
  }
`, `  jeWindows.mixin(target, source);
`],
  ['let memoizeQueryTypeCounter = 0;', 'let memoizeQueryTypeCounter = 0;\nconst NO_QUERIES = exports.NO_QUERIES = Object.freeze({});'],
  ['    if (!this._memoizedQueries[type]) {', '    if (this._memoizedQueries === NO_QUERIES) this._memoizedQueries = {};\n    if (!this._memoizedQueries[type]) {']);
