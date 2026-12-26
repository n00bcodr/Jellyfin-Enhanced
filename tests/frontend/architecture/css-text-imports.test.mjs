// frontend.md §3 D1/D2: static stylesheets live in client/src/**/*.css and are imported as text (esbuild's
// `text` loader, scripts/client-build.mjs). Every .css file must reach a shipped output, and that output must
// carry the file's text byte for byte as one string literal, so the stylesheet a page injects is exactly the file.
// je-test: with client-sources
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { listSources, repoRoot, ts } from './scan.mjs';

const plugin = 'Jellyfin.Plugin.JellyfinEnhanced';

/** {css file: [output js]} from each built output's source map. */
function cssOutputs() {
  const ledger = JSON.parse(readFileSync(join(repoRoot, 'client/generated-manifest.json'), 'utf8'));
  const found = {};
  for (const { output } of ledger.entries) {
    const map = JSON.parse(readFileSync(join(repoRoot, plugin, `${output}.map`), 'utf8'));
    for (const source of map.sources) {
      const file = posix.normalize(posix.join(posix.dirname(`${plugin}/${output}`), source));
      if (file.endsWith('.css')) (found[file] ??= []).push(output);
    }
  }
  return found;
}

/** Every string and no-substitution template literal value in the text of a built output. */
function literals(output, text) {
  const sf = ts.createSourceFile(output, text, { languageVersion: ts.ScriptTarget.Latest, jsDocParsingMode: ts.JSDocParsingMode.ParseNone }, false, ts.ScriptKind.JS);
  const values = new Set();
  (function visit(node) {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) values.add(node.text);
    ts.forEachChild(node, visit);
  })(sf);
  return values;
}

test('every client/src .css file is shipped as its exact text', () => {
  const css = listSources(['.css']);
  assert.ok(css.length > 0, 'no .css sources found');
  const outputs = cssOutputs();
  assert.deepEqual(Object.keys(outputs).sort(), css, 'every .css source is bundled by some output, and only existing files are');
  // An output that carries several stylesheets is read and parsed once.
  const contents = new Map([...new Set(Object.values(outputs).flat())].map(output => {
    const built = readFileSync(join(repoRoot, plugin, output), 'utf8');
    return [output, { built, values: literals(output, built) }];
  }));
  for (const file of css) {
    const text = readFileSync(join(repoRoot, file), 'utf8');
    const selector = text.replace(/\/\*[\s\S]*?\*\//g, '').match(/[^\s{}][^{}]*?(?=\s*\{)/)?.[0];
    assert.ok(selector, `${file}: no selector`);
    for (const output of outputs[file]) {
      const { built, values } = contents.get(output);
      assert.ok(values.has(text), `${output} carries ${file} byte for byte`);
      assert.ok(built.includes(selector) || built.includes(JSON.stringify(selector).slice(1, -1)), `${output} contains ${file}'s first selector ${selector}`);
    }
  }
});

test('the served bundle carries every stylesheet of its scripts without the comments, and nothing else less', () => {
  let checked = 0;
  for (const [file, outputs] of Object.entries(cssOutputs())) {
    const rules = readFileSync(join(repoRoot, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ');
    for (const output of outputs) {
      const twin = join(repoRoot, plugin, 'min', output);
      if (!existsSync(twin)) continue; // (Not in the bundle.)
      const served = [...literals(output, readFileSync(twin, 'utf8'))].map(text => text.replace(/\s+/g, ' '));
      assert.ok(served.includes(rules), `min/${output} carries the rules of ${file}, without comments`);
      checked++;
    }
  }
  assert.ok(checked > 0);
});
