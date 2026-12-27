// Every style text of the client: its .css files and the texts in its TypeScript, with the constants a template names put in.
// Not a test file (no `.test.mjs`): old-engine-styles.test.mjs asks it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { lineOf, nodesOf, resolve, resolveImport, ts, unwrap } from '../guards/lib.mjs';
import { listSources, repoRoot } from './scan.mjs';

/**
 * @returns {{ file: string, line: number, kind: 'sheet' | 'attribute' | 'cssText', css: string }[]} rules; what stands in a
 * `style="…"`, which a page keeps as it is written; and declarations alone, which code sets on an element.
 */
export function cssTexts(project) {
  const known = new Map(), out = [];
  /** The text of an expression as far as the source says it: of two, the first. */
  function text(expression) {
    const node = unwrap(expression);
    if (known.has(node)) return known.get(node);
    known.set(node, null); // (What names itself.)
    known.set(node, read(node));
    return known.get(node);
  }
  function read(node) {
    if (ts.isStringLiteralLike(node) || ts.isNumericLiteral(node)) return node.text;
    if (ts.isTemplateExpression(node)) return node.templateSpans.reduce((css, { expression, literal }) => css + (text(expression) ?? stand(css)) + literal.text, node.head.text);
    if (ts.isConditionalExpression(node)) return text(node.whenTrue) || text(node.whenFalse);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const parts = [text(node.left), text(node.right)];
      return parts.every(part => part === null) ? null : parts.map(part => part ?? '1').join('');
    }
    if (ts.isIdentifier(node)) {
      const here = resolve(node), binding = here && (resolveImport(project, here) ?? here);
      return binding && ts.isVariableDeclaration(binding.decl) && binding.decl.initializer ? text(binding.decl.initializer) : null;
    }
    const list = ts.isCallExpression(node) && node.expression.name?.text === 'join' ? unwrap(node.expression.expression) : null;
    return list && ts.isArrayLiteralExpression(list) ? list.elements.map(entry => text(entry) ?? '1').join(node.arguments[0] ? text(node.arguments[0]) ?? ',' : ',') : null;
  }
  /** What stands for a value that only the running page knows: a number in a value or a name, nothing between two rules or declarations. */
  const stand = css => /#$/.test(css) ? 'fff' : /(?:^|[};{])\s*$/.test(css.replace(/\/\*[^]*?\*\//g, '')) ? '' : '1';

  if (!project.synthetic) for (const file of listSources(['.css'])) out.push({ file, line: 1, kind: 'sheet', css: readFileSync(join(repoRoot, file), 'utf8') });
  for (const sf of project.files) {
    for (const kind of [ts.SyntaxKind.StringLiteral, ts.SyntaxKind.NoSubstitutionTemplateLiteral, ts.SyntaxKind.TemplateExpression]) for (const node of nodesOf(sf, kind)) {
      const css = text(node) ?? '', add = (what, found) => out.push({ file: sf.fileName, line: lineOf(node), kind: what, css: found });
      for (const [, inside] of css.matchAll(/<style[^>]*>([^]*?)<\/style>/g)) add('sheet', inside);
      for (const [, , inside] of css.matchAll(/\bstyle=(["'])([^]*?)\1/g)) if (inside.includes(':')) add('attribute', inside);
      if (/<[a-z]/i.test(css)) continue;
      if (/[\w\])*"]\s*\{[^{}]*[a-z-]+\s*:[^{}]*\}/.test(css)) add('sheet', css);
      else if (!/[{}]/.test(css) && /^\s*(?:[a-z-]+\s*:[^:;]+;\s*)*[a-z-]+\s*:[^:;]+;?\s*$/.test(css) && /;/.test(css)) add('cssText', css);
    }
  }
  return out;
}
