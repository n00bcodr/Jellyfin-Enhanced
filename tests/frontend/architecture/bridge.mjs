// Rules 3 and 4 of frontend.md §2.4 for feature-boundaries.test.mjs: who may touch `JE.internals` and the raw
// `window.JellyfinEnhanced`. Not a test file.
//
// Both are found by name and scope in the syntax tree, without the type checker (which cost most of a second). What a
// type checker would add, where a value goes, is followed here from the few places that name it, and it may only go
// where it can be followed: anything else counts as a violation, whether or not a foreign slot is read at the end.
import { classify, isFeatureHostFile, srcRoot, ts } from './scan.mjs';
import { callsNamed, enclosingFunction, findProperty, importedReferences, isAssignmentOperator, nodesOf, receiverOf, references, resolve,
  resolveImport, resolveModule, unwrap } from '../guards/lib.mjs';

const K = ts.SyntaxKind;
const INTERNALS = 'internals', RAW_GLOBAL = 'JellyfinEnhanced';
/** The one accessor a host file may hand out: `featureContext(…, { internalsObject: () => JE.internals })`. */
const ACCESSOR = 'internalsObject';
const WORDS = new Set([INTERNALS, RAW_GLOBAL, ACCESSOR]);
/** Only a file with one of the words in its text (or an escape, which can spell anything) can name them. */
const WRITTEN = /internals|JellyfinEnhanced|\\[ux]/;
const CONTEXT = `${srcRoot}/host/context.ts`;

/**
 * Rule 4's platform files (frontend.md §2.4 rule 4, §5.2; step 1 decision, applied in C4): the core platform hosts
 * that stay in host/ after C1 and core/lifecycle-entry.ts. They are how the platform reaches the global, not features.
 */
export const PLATFORM_GLOBAL_FILES = new Set([
  'core-host.ts', 'api-host.ts', 'dom-host.ts', 'navigation-host.ts', 'session-host.ts', 'ui-host.ts',
  'admin-config-host.ts', 'bootstrap-pages-host.ts',
].map(name => `${srcRoot}/host/${name}`).concat(`${srcRoot}/core/lifecycle-entry.ts`));

const isThis = expression => Boolean(expression) && unwrap(expression).kind === K.ThisKeyword;

/** The outermost expression whose value is `node` (through parentheses, `as`, `!`, `satisfies`, `<T>` and `await`). */
function outermost(node) {
  let e = node;
  while (e.parent?.expression === e && unwrap(e.parent) !== e.parent) e = e.parent;
  return e;
}

/** Is this object literal written as an assignment target (`({ a } = v)`, `for ({ a } of vs)`, nested)? */
function isAssignmentPattern(node) {
  if (!ts.isObjectLiteralExpression(node) && !ts.isArrayLiteralExpression(node)) return false;
  const e = outermost(node), p = e.parent;
  if (ts.isBinaryExpression(p)) return p.left === e && p.operatorToken.kind === K.EqualsToken;
  if (ts.isForOfStatement(p) || ts.isForInStatement(p)) return p.initializer === e;
  if (ts.isPropertyAssignment(p)) return p.initializer === e && isAssignmentPattern(p.parent);
  return ts.isArrayLiteralExpression(p) && isAssignmentPattern(p);
}

const isPattern = node => ts.isObjectBindingPattern(node) || (ts.isObjectLiteralExpression(node) && isAssignmentPattern(node));

/** What a pattern takes apart, where that is written next to it (`= value`, a parameter's default), else undefined. */
function patternSource(pattern) {
  const e = ts.isObjectBindingPattern(pattern) ? pattern : outermost(pattern), p = e.parent;
  if (ts.isVariableDeclaration(p) || ts.isParameter(p)) return p.initializer;
  return ts.isBinaryExpression(p) && p.left === e ? p.right : undefined;
}

/** Is this identifier the value of its binding, not what a pattern assigns to, nor a member, a type or an import that is spelled alike? */
function isUse(id) {
  const p = id.parent;
  if (p.name === id ? !ts.isShorthandPropertyAssignment(p) : p.propertyName === id) return false;
  if ((p.name === id || p.initializer === id) && isAssignmentPattern(p.parent)) return false;
  return !ts.isExportSpecifier(p) && !ts.isQualifiedName(p) && !ts.isTypeNode(p);
}

/**
 * The violations of rules 3 and 4 in `project` (guards/lib.mjs), as `{ file: { key: count } }`.
 *
 * Rule 3. An internals reference is any read of a property named `internals` on anything but `this`: `.internals`,
 * `?.internals`, `['internals']`, `[k]` with a const or a parameter typed `'internals'`, `Reflect.get(x, 'internals')`
 * and destructuring, in declarations, parameters, for-of heads and assignment patterns. The word may not be written as a
 * string anywhere but in such a key. Outside a feature host file each reference is a violation (`internals <slot>`, `*`
 * for the whole object). In a host file the object is the owner's own, but every slot read off it must be one the
 * feature owns (internals-owners.json); a dynamic key or a `...rest` is not provably owned (`internals-foreign ?`).
 *
 * The object is followed through casts, `||=` and the like, `?:`, variables, and the calls of a named function that
 * returns it, into the files that import either. It may be read from, held in a variable, compared, and returned by
 * `internalsObject` (what featureContext takes; only host/context.ts may read that) or by a named function that is only
 * ever called. Passed on in any other way (an argument, a member, a class, a re-export, the function itself as a value)
 * it counts as `*`.
 *
 * Rule 4. Reading a property named `JellyfinEnhanced` in any of these forms, or the bare global, is allowed only in
 * host/context.ts, features/<f>/host*.ts, bootstrap/** and PLATFORM_GLOBAL_FILES (frontend.md §2.4 rule 4, §5.2; step
 * C4). The one exception is an object literal of the file's own that has a member of that name.
 */
export function bridgeViolations(owners, project) {
  const violations = {}, done = new Set();
  const once = node => !done.has(node) && Boolean(done.add(node));
  const bump = (file, key) => { (violations[file] ??= {})[key] = (violations[file][key] ?? 0) + 1; };
  const fileOf = node => node.getSourceFile().fileName;
  const bindingOf = id => { const b = resolve(id); return (b && resolveImport(project, b)) ?? b; };

  /** The names a key can have: a literal's text, that of the const it names, or those its written type lists. null: not known. */
  function keyNames(key, depth = 0) {
    const e = unwrap(key);
    if (ts.isStringLiteralLike(e) || ts.isNumericLiteral(e)) return [e.text];
    const d = ts.isIdentifier(e) ? bindingOf(e)?.decl : undefined;
    const names = d && ts.isVariableDeclaration(d) && d.initializer && d.parent.flags & ts.NodeFlags.Const && depth < 5 ? keyNames(d.initializer, depth + 1) : null;
    if (names) return names;
    const type = ts.isAsExpression(key) ? key.type : d?.type;
    const parts = type ? (ts.isUnionTypeNode(type) ? type.types : [type]) : [];
    return parts.length && parts.every(t => ts.isLiteralTypeNode(t) && ts.isStringLiteral(t.literal)) ? parts.map(t => t.literal.text) : null;
  }
  /** The names a pattern's element reads. null: a rest element or a dynamic key. */
  function elementNames(element) {
    if (element.dotDotDotToken || ts.isSpreadAssignment(element)) return null;
    const key = element.propertyName ?? element.name;
    return ts.isComputedPropertyName(key) ? keyNames(key.expression) : [key.text];
  }
  const patternNames = pattern => (pattern.elements ?? pattern.properties).flatMap(element => elementNames(element) ?? ['?']);
  /** A property read, `a.b`, `a?.['b']`, `a[k]` or `Reflect.get(a, 'b')`: `{ object, names }`, names null for a dynamic key. */
  function readOf(node) {
    if (ts.isPropertyAccessExpression(node)) return { object: node.expression, names: [node.name.text] };
    if (ts.isElementAccessExpression(node)) return { object: node.expression, names: keyNames(node.argumentExpression) };
    if (!ts.isCallExpression(node) || node.arguments.length < 2) return null;
    const callee = unwrap(node.expression), receiver = receiverOf(node);
    return receiver && ts.isIdentifier(receiver) && receiver.text === 'Reflect' && (callee.name ?? callee.argumentExpression).text === 'get'
      ? { object: node.arguments[0], names: keyNames(node.arguments[1]) } : null;
  }

  // Rule 3: where an internals object goes. `counted`: this very expression is a violation already (outside a host file).
  function slot(node, name) {
    const file = fileOf(node);
    if (!isFeatureHostFile(file)) bump(file, `internals ${name}`);
    else if (!(owners[name] ?? []).includes(classify(file).feature)) bump(file, `internals-foreign ${name}`);
  }
  /** The slots that what stands around the internals object `e` reads directly off it, or null. */
  function slotsRead(e) {
    const p = e.parent, read = readOf(p);
    if (read?.object === e) return read.names ?? ['?'];
    const target = p.initializer === e ? p.name : ts.isBinaryExpression(p) && p.right === e && p.operatorToken.kind === K.EqualsToken ? unwrap(p.left) : null;
    return target && isPattern(target) ? patternNames(target) : null;
  }
  function value(node, counted = false) {
    const e = outermost(node), p = e.parent;
    if (!once(e)) return;
    const names = slotsRead(e);
    for (const name of names ?? []) slot(e, name);
    if (ts.isBinaryExpression(p)) {
      const operator = p.operatorToken.kind, right = p.right === e;
      if (operator === K.InKeyword) { if (right && !counted) for (const name of keyNames(p.left) ?? ['?']) slot(e, name); return; }
      const assigns = isAssignmentOperator(operator);
      if (right && assigns && !names) held(unwrap(p.left), e, counted);
      if (assigns || [K.BarBarToken, K.AmpersandAmpersandToken, K.QuestionQuestionToken].includes(operator) || (operator === K.CommaToken && right)) value(p, counted);
      return;   // a comparison
    }
    if (names) return;
    if ((ts.isVariableDeclaration(p) || ts.isParameter(p)) && p.initializer === e) held(p.name, e, counted);
    else if (ts.isConditionalExpression(p)) { if (p.condition !== e) value(p, counted); }
    else if (ts.isReturnStatement(p) || (ts.isArrowFunction(p) && p.body === e)) returned(enclosingFunction(e), e, counted);
    else if (![K.ExpressionStatement, K.VoidExpression, K.TypeOfExpression, K.PrefixUnaryExpression, K.IfStatement].includes(p.kind)) lost(e, counted);
  }
  /** The object went where it cannot be followed. */
  const lost = (node, counted) => { if (!counted) slot(node, '*'); };
  /** `target` holds the object from here on. */
  function held(target, from, counted) {
    if (ts.isIdentifier(target)) follow(bindingOf(target), from, counted, id => value(id));
    else if (!readOf(target)?.names?.includes(INTERNALS)) lost(from, counted);   // `JE.internals = …` is where it was
  }
  /** `fn` returns the object: as the accessor, called on the spot, or as a named function that is only called. */
  function returned(fn, from, counted) {
    const e = ts.isExpression(fn) ? outermost(fn) : fn, p = e.parent;
    if (!once(fn)) return;
    const member = ts.isPropertyAssignment(p) ? p.name : ts.isMethodDeclaration(fn) && ts.isObjectLiteralExpression(p) ? fn.name : null;
    if (member?.text === ACCESSOR && isFeatureHostFile(fileOf(fn))) return;
    const called = node => { const f = outermost(node), call = f.parent; if (ts.isCallExpression(call) && call.expression === f) value(call); else lost(f); };
    if (ts.isCallExpression(p) && p.expression === e) called(e);
    else if (ts.isFunctionDeclaration(fn) && fn.name) follow(resolve(fn.name), from, counted, called);
    else if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) follow(resolve(p.name), from, counted, called);
    else lost(from, counted);
  }
  /** `use` every place that has the value of `binding`, in its file and in those that import it by name. */
  function follow(binding, from, counted, use) {
    if (!binding) { lost(from, counted); return; }
    if (!once(binding)) return;
    for (const id of [...references(binding), ...importedReferences(project, binding)]) if (isUse(id)) use(id);
    const home = fileOf(binding.nameNode), statement = topStatement(binding.nameNode);
    const isListed = s => ts.isExportDeclaration(s) && !s.moduleSpecifier && s.exportClause?.elements?.some(x => (x.propertyName ?? x.name).text === binding.nameNode.text);
    if (!(ts.canHaveModifiers(statement) && ts.getModifiers(statement)?.some(m => m.kind === K.ExportKeyword)) && !statement.parent.statements.some(isListed)) return;
    for (const node of project.files.flatMap(passedOn)) if (resolveModule(project, fileOf(node), node.text) === home) lost(node);
  }
  const topStatement = node => { let s = node; while (!ts.isSourceFile(s.parent)) s = s.parent; return s; };
  /** The module names of `export … from`, `import * as` and `import()`, which give a file's exports to places not looked at. */
  const passedOn = sf => [
    ...nodesOf(sf, K.ExportDeclaration).filter(node => !node.isTypeOnly).map(node => node.moduleSpecifier),
    ...nodesOf(sf, K.NamespaceImport).map(node => node.parent.parent.moduleSpecifier),
    ...nodesOf(sf, K.ImportKeyword).map(node => node.parent.arguments?.[0]),
  ].filter(node => node && ts.isStringLiteralLike(node));

  /** Rule 4's exception: an object literal here, or in the variable's declaration, that has such a member. */
  function isOwnObject(expression) {
    if (!expression) return false;
    const e = unwrap(expression), d = ts.isIdentifier(e) ? bindingOf(e)?.decl : undefined;
    return Boolean(findProperty(d && ts.isVariableDeclaration(d) && d.initializer ? unwrap(d.initializer) : e, RAW_GLOBAL));
  }

  for (const sf of project.files) {
    const file = sf.fileName, host = isFeatureHostFile(file);
    const globalAllowed = host || file === CONTEXT || classify(file).area === 'bootstrap' || PLATFORM_GLOBAL_FILES.has(file);
    /** `node` reads the properties `names` of `object`: a member expression, or a pattern's element (`target`: what it is given to). */
    function read(node, object, names, target) {
      if (names?.includes(RAW_GLOBAL) && !globalAllowed && !isOwnObject(object)) bump(file, `raw-global ${RAW_GLOBAL}`);
      if (names?.includes(ACCESSOR) && file !== CONTEXT) slot(node, '*');
      if (!names?.includes(INTERNALS) || isThis(object)) return;
      if (target && isPattern(target)) { for (const name of patternNames(target)) slot(node, name); return; }
      const counted = !host && !(!target && slotsRead(outermost(node)));
      if (counted) slot(node, '*');
      if (target) held(target, node, counted); else value(node, counted);
    }
    function element(node, names = elementNames(node)) {
      const pattern = node.parent;
      if (!isPattern(pattern)) return;
      const to = ts.isPropertyAssignment(node) ? unwrap(node.initializer) : node.name;
      read(node, patternSource(pattern), names, ts.isBinaryExpression(to) ? unwrap(to.left) : to);   // `{ k: x = d }` → x
    }
    for (const kind of WRITTEN.test(sf.text) ? [K.Identifier, K.StringLiteral, K.NoSubstitutionTemplateLiteral] : []) {
      for (const node of nodesOf(sf, kind)) {
        if (!WORDS.has(node.text)) continue;
        const p = node.parent;
        if (ts.isPropertyAccessExpression(p) && p.name === node) read(p, p.expression, [node.text]);
        else if ((p.propertyName ?? p.name) === node) element(p, [node.text]);
        else if (kind !== K.Identifier) { if (node.text === INTERNALS && !isKey(node)) slot(node, '?'); }
        else if (node.text === RAW_GLOBAL && !globalAllowed && isUse(node) && !resolve(node)) bump(file, `raw-global ${RAW_GLOBAL}`);
      }
    }
    for (const node of nodesOf(sf, K.ElementAccessExpression)) read(node, node.expression, keyNames(node.argumentExpression));
    for (const node of callsNamed(sf, 'get')) { const r = readOf(node); if (r) read(node, r.object, r.names); }
    for (const node of nodesOf(sf, K.ComputedPropertyName)) element(node.parent);
  }
  /** Is this string (or a const with its value, wherever that is used) a key of a read, or part of a type? */
  function isKey(node) {
    const e = outermost(node), p = e.parent;
    if (ts.isLiteralTypeNode(p) || ts.isComputedPropertyName(p) || p.name === e) return true;
    if ((ts.isElementAccessExpression(p) && p.argumentExpression === e) || (p.arguments?.[1] === e && readOf(p))) return true;
    if (!ts.isVariableDeclaration(p) || !ts.isIdentifier(p.name) || !(p.parent.flags & ts.NodeFlags.Const)) return false;
    const binding = resolve(p.name);
    return [...references(binding), ...importedReferences(project, binding)].filter(isUse).every(isKey);
  }
  return violations;
}
