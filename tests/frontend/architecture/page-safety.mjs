// What JE's own page code must never do again, whoever writes it. Every rule here allows nothing: there is no baseline.
// Each scanner returns [{ rule, file, line, text }]. (Raw values in HTML and CSS have their own guards: tests/frontend/guards.)
import { lastName, lineOf, snippet, ts, unwrap, nodesOf } from '../guards/lib.mjs';
import { plusOperands } from '../guards/escape.mjs';

const finding = (rule, node) => ({ rule, file: node.getSourceFile().fileName, line: lineOf(node), text: snippet(node), node });

const HOLE = '\u0001';
/** Every text the code writes, whole: a literal, or a template or a sum of texts with HOLE for each value in it. */
function* textsOf(sf) {
  const isSum = node => ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken;
  const parts = node => ts.isStringLiteralLike(node) ? [node.text]
    : ts.isTemplateExpression(node) ? [node.head.text, ...node.templateSpans.flatMap(span => [span.expression, span.literal.text])]
      : isSum(node) ? plusOperands(node).flatMap(part => parts(unwrap(part))) : [node];
  for (const node of nodesOf(sf, ts.SyntaxKind.StringLiteral, ts.SyntaxKind.NoSubstitutionTemplateLiteral, ts.SyntaxKind.TemplateExpression, ts.SyntaxKind.BinaryExpression)) {
    if (ts.isBinaryExpression(node) && !isSum(node)) continue;
    let { parent } = node;
    while (ts.isParenthesizedExpression(parent)) ({ parent } = parent);
    if (isSum(parent)) continue;
    const list = parts(node);
    yield { node, parts: list, text: list.map(part => typeof part === 'string' ? part : HOLE).join('') };
  }
}

const NEW_TAB = /<a\b[^>]*\btarget\s*=\s*["']?_blank[^>]*>?/gi;
const PRIVATE = /\brel\s*=\s*["']noopener noreferrer["']/;

/** The links in a page's markup that open a new tab without `rel="noopener noreferrer"`. */
export const tellingLinks = markup => [...markup.matchAll(NEW_TAB)].map(match => match[0]).filter(tag => !PRIVATE.test(tag));

/**
 * A link to a new tab that hands the other site a way back to this page, or this server's address. Jellyfin's own page
 * rules out the second for links and picture elements (`<meta name="referrer" content="no-referrer">`); they say it
 * themselves, so that they do not hang on that one line. It does not reach a background in a style: Chromium names the
 * server there whatever the page says.
 */
export function linksThatTell(project) {
  const out = [];
  for (const sf of project.files) {
    for (const { node, text } of textsOf(sf)) if (tellingLinks(text).length) out.push(finding('link-that-tells', node));
    for (const node of nodesOf(sf, ts.SyntaxKind.BinaryExpression)) {
      if (node.operatorToken.kind !== ts.SyntaxKind.EqualsToken || lastName(node.left) !== 'target' || !ts.isStringLiteralLike(unwrap(node.right)) || unwrap(node.right).text !== '_blank') continue;
      let scope = node.parent;
      while (!ts.isBlock(scope) && !ts.isSourceFile(scope) && !ts.isCaseClause(scope)) scope = scope.parent;
      if (!scope.getText().includes(`${node.left.expression.getText()}.rel = 'noopener noreferrer'`)) out.push(finding('link-that-tells', node));
    }
  }
  return out;
}

/** An address of TMDB's pictures written by hand: `tmdbImage` (client/src/core/tmdb-image.ts) checks the path. */
export function tmdbPicturesByHand(project) {
  const out = [];
  for (const sf of project.files) {
    if (sf.fileName === 'client/src/core/tmdb-image.ts') continue;
    for (const { node, text } of textsOf(sf)) if (/image\.tmdb\.org\/t\/p/.test(text)) out.push(finding('tmdb-picture-by-hand', node));
  }
  return out;
}

/** What a picture of TMDB or YouTube is made of, in an expression or in what its names were given in the same file. */
const FOREIGN_PICTURE = /\btmdbImage\(|img\.youtube\.com/;

/** A picture element of TMDB or YouTube that leaves it to Jellyfin's page not to say which server asks (see `linksThatTell`). */
export function picturesThatTell(project) {
  const out = [];
  for (const sf of project.files) {
    if (!FOREIGN_PICTURE.test(sf.text)) continue;
    const foreign = node => {
      const text = node.getText();
      return FOREIGN_PICTURE.test(text) || (text.match(/\b[a-zA-Z_$][\w$]*\b/g) ?? []).some(name => new RegExp(`\\b(?:const|let) ${name.replace(/\$/g, '\\$')} =[^;]*(?:\\btmdbImage\\(|img\\.youtube\\.com)`).test(sf.text));
    };
    for (const { parts } of textsOf(sf)) {
      let tag = '';
      for (const part of parts) {
        if (typeof part !== 'string') {
          if (/<img\b[^>]*\ssrc=["']$/.test(tag) && !/\sreferrerpolicy="no-referrer"/.test(tag.slice(tag.lastIndexOf('<img'))) && foreign(part)) out.push(finding('picture-that-tells', part));
          tag += HOLE;
        } else tag += part;
      }
    }
    for (const node of nodesOf(sf, ts.SyntaxKind.BinaryExpression)) {
      if (node.operatorToken.kind !== ts.SyntaxKind.EqualsToken || lastName(node.left) !== 'src' || !foreign(node.right)) continue;
      const element = node.left.expression.getText();
      if (!sf.text.slice(0, node.getStart()).includes(`${element}.referrerPolicy = 'no-referrer'`)) out.push(finding('picture-that-tells', node));
    }
  }
  return out;
}
