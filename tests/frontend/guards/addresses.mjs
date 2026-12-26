// O1: requests to addresses of Jellyfin's API that Jellyfin marks as obsolete. Jellyfin 12 answers them beside the new ones;
// Jellyfin 13 lets an administrator switch them all off and has begun to remove them.
//
//   O1-obsolete-address  text (a string, a template, or strings joined with +) that holds /Users/{id}/Items and the other
//                        addresses with the person in the path, or a getUrl() of a whole controller that is obsolete.
//                        The person belongs in the query: /Items?userId=…, /UserImage?userId=….
//
// The list is every [Obsolete] route of Jellyfin.Api/Controllers in 12.4 that a client may ask for. Calls of Jellyfin's own
// ApiClient methods (getItem, getItems, …) are not found here: which address those use is Jellyfin's to change.
import { calleeName, lineOf, nodesOf, scopeName, snippet, ts } from './lib.mjs';

const OF_A_PERSON = /(?:^|\/)users\/[^/?#]+\/(?:items|views|groupingoptions|suggestions|favoriteitems|playeditems|playingitems|images|configuration|password|authenticate)(?![\w-])/i;
const WHOLE = /^\/?(?:musicgenres|artists|trailers|livetv\/recordings\/(?:series|groups))(?![\w-])/i;

/** The text an expression puts together, with {} for each part that is not a literal; null when it is no text. */
function textOf(node) {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map(span => `{}${span.literal.text}`).join('');
  if (ts.isParenthesizedExpression(node)) return textOf(node.expression);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const [left, right] = [textOf(node.left), textOf(node.right)];
    return left === null && right === null ? null : `${left ?? '{}'}${right ?? '{}'}`;
  }
  return null;
}

const TEXTS = [ts.SyntaxKind.StringLiteral, ts.SyntaxKind.NoSubstitutionTemplateLiteral, ts.SyntaxKind.TemplateExpression, ts.SyntaxKind.BinaryExpression];
const isJoined = node => ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken;

export function scanAddresses(project) {
  const found = [];
  for (const file of project.files) {
    for (const node of nodesOf(file, ...TEXTS)) {
      // A joined text is read once, as a whole.
      if (isJoined(node.parent)) continue;
      const text = textOf(node);
      if (text === null) continue;
      const asked = ts.isCallExpression(node.parent) && node.parent.arguments[0] === node && calleeName(node.parent) === 'getUrl';
      if (!OF_A_PERSON.test(text) && !(asked && WHOLE.test(text))) continue;
      found.push({ rule: 'O1-obsolete-address', file: file.fileName, key: `O1-obsolete-address ${scopeName(node)}`, line: lineOf(node), text: snippet(node, 90) });
    }
  }
  return found;
}
