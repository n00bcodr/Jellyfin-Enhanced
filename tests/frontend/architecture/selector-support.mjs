// Which selectors the client asks the page for: the text of every selector that reaches querySelector, querySelectorAll,
// matches or closest, followed back through constants, templates, lists, imports and the parameters of helpers.
// Not a test file (no `.test.mjs`): selector-support.test.mjs asks it.
import {
  callsNamed, functionName, functionOf, importedReferences, isFunctionLike, lineOf, nodesOf, propertyName, receiverOf, references, resolve, resolveImport, returnedExpressions, ts, unwrap
} from '../guards/lib.mjs';

const QUERIES = ['querySelector', 'querySelectorAll', 'matches', 'closest'];
/** Methods that hand each entry of their list to a function. */
const EACH = new Set(['map', 'flatMap', 'forEach', 'some', 'every', 'filter', 'find', 'findIndex']);
/** What names a selector in another file. */
const SELECTOR = /sel(?:ectors?)?$/i;
/** Stands for a value only the running page knows; a name, so that a selector around it stays one. */
const VALUE = 'x';
/** Markup, and the rules of a style sheet: what else goes by the same names. */
const NO_SELECTOR = /[{<]/;

/** @returns {{ file: string, line: number, asked: string, selectors: string[] }[]} every query, its argument as the source has it, and what that can be: nothing where the source does not say it in a way that is read here. */
export function queries(project) {
  const known = new Map();
  const properties = new Map();
  for (const sf of project.files) for (const node of nodesOf(sf, ts.SyntaxKind.PropertyAssignment)) {
    const name = propertyName(node);
    if (properties.has(name)) properties.get(name).push(node.initializer); else properties.set(name, [node.initializer]);
  }

  /** What `parts` can be put together: each in turn with everything it can be, beside the first of the others. */
  const joined = (parts, between = '') => {
    const first = parts.map(part => part[0] ?? VALUE);
    return [first.join(between), ...parts.flatMap((part, i) => part.slice(1).map(text => first.with(i, text).join(between)))];
  };
  const all = nodes => [...new Set(nodes.flatMap(node => texts(node)))];

  /** What the parameter is given: the entries of a list, or the argument of every call of a function with that name. */
  function given(parameter) {
    if (parameter.type && !/\bstring\b/.test(parameter.type.getText())) return [];
    const fn = parameter.parent, index = fn.parameters.indexOf(parameter);
    let { parent } = fn;
    while (ts.isParenthesizedExpression(parent)) ({ parent } = parent);
    if (ts.isCallExpression(parent) && parent.arguments.includes(fn)) {
      const list = receiverOf(parent);
      return index === 0 && list && EACH.has(parent.expression.name?.text) ? texts(list) : [];
    }
    const own = fn.name ? resolve(fn.name) : ts.isVariableDeclaration(parent) ? resolve(parent.name) : null;
    const calls = own ? [...references(own), ...importedReferences(project, own)].map(id => id.parent).filter(node => ts.isCallExpression(node)) : [];
    // A helper that is called as a method (`JE.helpers.…`) is known by its name alone: only where the parameter says what it is.
    if (SELECTOR.test(parameter.name.getText()) && functionName(fn)) calls.push(...project.files.flatMap(sf => callsNamed(sf, functionName(fn)).filter(receiverOf)));
    const args = calls.flatMap(call => call.arguments[index] ?? []);
    return all(parameter.initializer ? [parameter.initializer, ...args] : args);
  }

  function declared(id) {
    const here = resolve(id), binding = here && (resolveImport(project, here) ?? here);
    if (!binding) return [];
    let { decl } = binding;
    // (Of a pair taken apart: every text of the list it comes from.)
    if (ts.isBindingElement(decl) && ts.isArrayBindingPattern(decl.parent)) decl = decl.parent.parent;
    if (ts.isParameter(decl) && isFunctionLike(decl.parent)) return given(decl);
    if (!ts.isVariableDeclaration(decl)) return [];
    if (ts.isForOfStatement(decl.parent.parent)) return texts(decl.parent.parent.expression);
    return decl.initializer ? texts(decl.initializer) : [];
  }

  /** Every text an expression can be (of a list: every entry), as far as the source says. */
  function texts(expression) {
    const node = unwrap(expression);
    if (known.has(node)) return known.get(node);
    known.set(node, []); // (A function that calls itself with its own parameter adds nothing.)
    const found = [...new Set(read(node))].filter(text => !NO_SELECTOR.test(text));
    known.set(node, found);
    return found;
  }
  function read(node) {
    if (ts.isStringLiteralLike(node)) return [node.text];
    if (ts.isTemplateExpression(node)) return joined([[node.head.text], ...node.templateSpans.flatMap(span => [texts(span.expression), [span.literal.text]])]);
    if (ts.isConditionalExpression(node)) return all([node.whenTrue, node.whenFalse]);
    if (ts.isBinaryExpression(node)) return node.operatorToken.kind === ts.SyntaxKind.PlusToken ? joined([texts(node.left), texts(node.right)]) : all([node.left, node.right]);
    if (ts.isArrayLiteralExpression(node)) return all(node.elements);
    if (ts.isSpreadElement(node)) return texts(node.expression);
    if (ts.isIdentifier(node)) return declared(node);
    // (By its name, as nothing here knows types: anywhere when it is called a selector, else in the same file.)
    if (ts.isPropertyAccessExpression(node)) return all((properties.get(node.name.text) ?? []).filter(value => SELECTOR.test(node.name.text) || value.getSourceFile() === node.getSourceFile()));
    if (!ts.isCallExpression(node)) return [];
    const list = receiverOf(node), method = node.expression.name?.text;
    if (list && method === 'join') return joined([texts(list), texts(list)], node.arguments[0] ? texts(node.arguments[0])[0] : ',');
    if (list && EACH.has(method)) return method.endsWith('ap') && isFunctionLike(unwrap(node.arguments[0])) ? all(returnedExpressions(unwrap(node.arguments[0]))) : texts(list);
    const callee = unwrap(node.expression), named = ts.isIdentifier(callee) ? resolve(callee) : null;
    const fn = named && functionOf(resolveImport(project, named) ?? named);
    return fn ? all(returnedExpressions(fn)) : [];
  }

  return project.files.flatMap(sf => QUERIES.flatMap(name => callsNamed(sf, name)).filter(call => receiverOf(call) && call.arguments[0])
    .map(call => ({ file: sf.fileName, line: lineOf(call), asked: call.arguments[0].getText(), selectors: texts(call.arguments[0]) })));
}

/** @returns {{ file: string, line: number, selector: string }[]} every selector of every query, once per query. */
export const askedSelectors = project => queries(project).flatMap(({ file, line, selectors }) => selectors.map(selector => ({ file, line, selector })));
