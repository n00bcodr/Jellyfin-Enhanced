'use strict';
// HTML parsing: parse5 turns the markup into a plain tree, once per distinct markup in a process, and the DOM nodes are
// built from that tree. jsdom's own way (browser/parser/html.js) has parse5 call into the DOM for every token. It is
// still used where the order of those calls can matter: markup whose nodes the parser moves (misnested formatting,
// content outside its table), node locations, and documents with custom elements.
const { LINK, NO_CLASSES } = require('./symbol-tree.cjs');
const state = require('./state.cjs');

const HTML_NS = 'http://www.w3.org/1999/xhtml';
const TEXT = 0, COMMENT = 1, ELEMENT = 2, DOCTYPE = 3;
/** Elements that run a script, load something or restyle the page when they enter a document: inserted one by one. */
const LOUD = new Set(['base', 'frame', 'iframe', 'link', 'script', 'style']);
const LIMIT = 24e6;                                          // characters of markup kept parsed

/** Parsed markup by context and text. */
class Cache {
  constructor() { this.trees = new Map(); this.size = 0; }
  get(context, markup) { return this.trees.get(context)?.get(markup); }
  set(context, markup, tree) {
    this.size += markup.length + 100;
    if (this.size > LIMIT) { this.trees.clear(); this.size = markup.length; }
    let trees = this.trees.get(context);
    if (trees === undefined) this.trees.set(context, trees = new Map());
    trees.set(markup, tree);
    return tree;
  }
}
const cache = new Cache();

let recorder;
/** parse5's own tree, noting whether the parser had to move anything. */
function record(parse5, run) {
  if (recorder === undefined) {
    const base = parse5.defaultTreeAdapter, moved = name => function (...args) { recorder.moved = true; return base[name](...args); };
    recorder = { ...base, moved: false, insertBefore: moved('insertBefore'), insertTextBefore: moved('insertTextBefore'), detachNode: moved('detachNode'), adoptAttributes: moved('adoptAttributes') };
  }
  recorder.moved = false;
  const result = run(recorder);
  return recorder.moved ? null : result;
}

const tokens = value => { const list = value.split(/\s+/).filter(Boolean); return list.length ? list : NO_CLASSES; };
/** How an attribute reaches a new element. */
const PLAIN = 0, CLASS = 1, ID = 2, STYLE = 3, HOOK = 4;
const kindOf = name => (name === 'class' ? CLASS : name === 'id' ? ID : name === 'style' ? STYLE : name === 'slot' || name.startsWith('on') ? HOOK : PLAIN);

/** The parse5 tree as the builder reads it. */
function compile(node) {
  if (node.nodeName === '#text') return { type: TEXT, data: node.value, loud: false };
  if (node.nodeName === '#comment') return { type: COMMENT, data: node.data, loud: false };
  if (node.nodeName === '#documentType') return { type: DOCTYPE, name: node.name, publicId: node.publicId, systemId: node.systemId, loud: false };
  const children = (node.content ?? node).childNodes.map(compile);
  const attributes = node.attrs.map(({ name, value, namespace, prefix }) => ({
    name, value, namespace: namespace ?? null, prefix: prefix === '' || prefix === undefined ? null : prefix,
    kind: prefix || namespace ? HOOK : kindOf(name), classes: name === 'class' ? tokens(value) : null,
  }));
  return {
    type: ELEMENT, name: node.tagName, namespace: node.namespaceURI, attributes, children, template: node.content !== undefined, source: node.attrs,
    is: node.attrs.find(({ name }) => name === 'is')?.value ?? null,
    loud: LOUD.has(node.tagName) || children.some(child => child.loud),
  };
}

let deps;
exports.use = more => { deps = more; };
/** Whether an element class handles attribute changes itself, by element name. */
const handlesAttributes = new Map();

/** A detached node with its attributes and content. */
function build(tree, document) {
  if (tree.type === TEXT) return deps.Text.createImpl(document._globalObject, [], { data: tree.data, ownerDocument: document });
  if (tree.type === COMMENT) return deps.Comment.createImpl(document._globalObject, [], { data: tree.data, ownerDocument: document });
  const element = make(tree, document);
  fill(element, tree, false);
  return element;
}
/** An element with its attributes. */
function make(tree, document) {
  const element = deps.createElement(document, tree.name, tree.namespace, null, tree.is, false), link = element[LINK];
  const { attributes } = tree;
  if (attributes.length > 0) {
    let handles = true;
    if (link.html) {
      handles = handlesAttributes.get(tree.name);
      if (handles === undefined) handlesAttributes.set(tree.name, handles = element._attrModified !== deps.HTMLElement.prototype._attrModified);
    }
    const list = element._attributeList;
    for (let i = 0; i < attributes.length; i++) {
      const { name, value, namespace, prefix, kind, classes } = attributes[i];
      const attribute = document._createAttribute({ namespace, namespacePrefix: prefix, localName: name, value });
      list.push(attribute);
      attribute._element = element;
      if (handles || kind === HOOK) element._attrModified(attribute._qualifiedName, value, null);
      else if (kind === CLASS) link.classes = classes;
      else if (kind === ID) link.id = value;
      else if (kind === STYLE) element._jeStyleText = value;
    }
  }
  if ('_parserInserted' in element) element._parserInserted = true;
  return element;
}
/**
 * The children of a new element, and the steps the parser takes around them. Nothing can see in what order a detached
 * tree is put together, except a form or select, which looks at its content whenever that grows: below one (`watched`)
 * every element goes in before its own children, as when parse5 inserts them.
 */
function fill(element, tree, watched) {
  const { children } = tree, { hooks } = element[LINK];
  if (hooks) element._pushedOnStackOfOpenElements?.();
  if (children.length > 0) {
    const target = tree.template ? element._templateContents : element, document = target._ownerDocument;
    const own = watched || element[LINK].watches === true;
    const listens = element._childTextContentChangeSteps !== deps.HTMLElement.prototype._childTextContentChangeSteps && element[LINK].html;
    for (let i = 0; i < children.length; i++) {
      const grows = own && children[i].type === ELEMENT, child = grows ? make(children[i], document) : build(children[i], document);
      append(target, child);
      if (own) { target._modified(); told(target, child); }
      if (grows) fill(child, children[i], true);
      if (listens && child.nodeType === 3) element._childTextContentChangeSteps();
    }
  }
  if (hooks) element._poppedOffStackOfOpenElements?.();
}
/** Node._descendantAdded: the nearest form or select hears of it and passes it on. */
function told(parent, child) {
  let link = parent[LINK];
  while (link !== null && link.watches !== true) link = link.parent;
  if (link !== null) link.object._descendantAdded(parent, child);
}
function append(parent, child) {
  const above = parent[LINK], link = child[LINK];
  link.parent = above;
  link.previous = above.last;
  if (above.last === null) above.first = link; else above.last.next = link;
  above.last = link;
}

const usable = document => !document._parseOptions.sourceCodeLocationInfo && !state.customElementsUsed && !state.shadowUsed;

/** parseFragment(markup, context), or null when jsdom has to do it. */
exports.fragment = (parse5, markup, context, document) => {
  if (!usable(document)) return null;
  const { scriptingEnabled = true } = document._parseOptions;   // a template's own document leaves it out
  let inForm = false;
  for (let link = context[LINK]; link !== null; link = link.parent) if (link.name === 'form') { inForm = true; break; }
  const encoding = context._localName === 'annotation-xml' ? context.getAttributeNS(null, 'encoding') : '';
  const where = `${scriptingEnabled} ${inForm} ${context._namespaceURI} ${context._localName} ${encoding}`;
  let trees = cache.get(where, markup);
  if (trees === undefined) {
    const element = (tagName, namespaceURI, attrs, parentNode) => ({ nodeName: tagName, tagName, namespaceURI, attrs, childNodes: [], parentNode });
    const above = inForm && context._localName !== 'form' ? element('form', HTML_NS, [], null) : null;
    const mock = element(context._localName, context._namespaceURI, encoding ? [{ name: 'encoding', value: encoding }] : [], above);
    const root = record(parse5, treeAdapter => {
      const parser = parse5.Parser.getFragmentParser(mock, { scriptingEnabled, treeAdapter });
      parser.tokenizer.write(markup, true);
      return treeAdapter.getFirstChild(parser.document);
    });
    trees = cache.set(where, markup, root === null ? null : root.childNodes.map(compile));
  }
  if (trees === null) return null;
  const fragment = deps.DocumentFragment.createImpl(document._globalObject, [], { ownerDocument: document });
  for (let i = 0; i < trees.length; i++) append(fragment, build(trees[i], document));
  if (trees.length > 0) deps.queueMutationObserverMicrotask();
  return fragment;
};

/** parseIntoDocument(markup, document) with jsdom's `adapter`: true when done, false when jsdom has to do it. */
exports.document = (parse5, markup, document, adapter) => {
  if (!usable(document)) return false;
  const { scriptingEnabled = true } = document._parseOptions, where = `${scriptingEnabled} document`;
  let tree = cache.get(where, markup);
  if (tree === undefined) {
    const parsed = record(parse5, treeAdapter => parse5.parse(markup, { scriptingEnabled, treeAdapter }));
    tree = cache.set(where, markup, parsed === null ? null : { mode: parsed.mode, children: parsed.childNodes.map(compile) });
  }
  if (tree === null) return false;
  const doctype = tree.children.find(({ type }) => type === DOCTYPE);
  if (doctype === undefined) adapter.setDocumentMode(document, tree.mode);
  for (const child of tree.children) {
    if (child.type === DOCTYPE) {
      adapter.setDocumentType(document, child.name, child.publicId, child.systemId);
      adapter.setDocumentMode(document, tree.mode);
    } else put(document, child, adapter);
  }
  return true;
};
/** Adds `tree` to a node of the document: a quiet subtree at once, anything else as parse5 would, node by node. */
function put(parent, tree, adapter) {
  if (tree.type === TEXT) adapter.insertText(parent, tree.data);
  else if (tree.type === COMMENT) parent._append(adapter.createCommentNode(tree.data));
  else if (!tree.loud && !state.customElementsUsed && !state.shadowUsed) parent._append(build(tree, adapter._ownerDocument()));
  else {
    const element = adapter.createElement(tree.name, tree.namespace, tree.source);
    parent._append(element);
    adapter.onItemPush(element);
    if (tree.template) fillTemplate(element, tree);
    else for (const child of tree.children) put(element, child, adapter);
    adapter.onItemPop(element, parent.nodeType === 9 ? undefined : parent);
  }
}
function fillTemplate(element, tree) {
  const contents = element._templateContents;
  for (const child of tree.children) append(contents, build(child, contents._ownerDocument));
}
