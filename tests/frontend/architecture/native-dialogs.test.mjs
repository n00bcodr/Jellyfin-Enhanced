// je-test: with client-sources
import test from 'node:test';
import assert from 'node:assert/strict';
import { lineOf, listSources, nodesOf, parse, ts } from './scan.mjs';

// The browser's own boxes never appear in many TV apps, so a question is always answered with no there, and elsewhere they
// stop the page. JE asks with features/shared/question.ts and says things with a toast; the settings page has Dashboard.alert.
const BOXES = /^(?:confirm|alert|prompt)$/;
/** Where Jellyfin's own window is asked first and the browser's only when there is none, or when it has failed. */
const LAST_RESORT = new Set([
  'client/src/admin/config/page/mappings.ts',
  'client/src/features/details-providers/review-dialogs.ts',
  'client/src/features/media-tags/admin/admin-tags.ts',
  'client/src/features/spoiler-guard/dialog.ts',
]);

function boxes(file, sf = parse(file)) {
  return nodesOf(sf, ts.SyntaxKind.CallExpression).filter(({ expression }) => ts.isIdentifier(expression) ? BOXES.test(expression.text)
    : ts.isPropertyAccessExpression(expression) && BOXES.test(expression.name.text) && /^(?:window|globalThis|self)$/.test(expression.expression.getText(sf)))
    .map(node => `${file}:${lineOf(sf, node)}`);
}

test('no browser box asks or tells anything', () => {
  assert.deepEqual(listSources(['.ts']).filter(file => !LAST_RESORT.has(file)).flatMap(file => boxes(file)), []);
});

test('the check sees a bare call and one on window, and not a method of the same name', () => {
  const sf = ts.createSourceFile('planted.ts', "if (confirm('?')) window.alert('!');\nDashboard.alert('fine'); page.confirm('fine');", ts.ScriptTarget.Latest, true);
  assert.deepEqual(boxes('planted.ts', sf), ['planted.ts:1', 'planted.ts:1']);
});
