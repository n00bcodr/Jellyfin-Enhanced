import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';

// The sheets of all features end up in one document, in the order they are first needed. A class that two features style by
// its name alone therefore looks different depending on what was opened before: one of them names its own container too.
const src = join(import.meta.dirname, '../../../client/src/features');

test('no class is styled by its name alone in two features', () => {
  const rules = new Map();
  for (const file of readdirSync(src, { recursive: true }).filter(name => name.endsWith('.css'))) {
    const css = readFileSync(join(src, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, selectors, body] of css.matchAll(/([^{};]+)\{([^{}]*)\}/g)) for (const selector of selectors.split(',').map(each => each.trim())) {
      if (!/^\.[\w-]+$/.test(selector)) continue;
      const feature = file.split(sep)[0], owners = rules.get(selector) ?? new Map();
      owners.set(feature, [...owners.get(feature) ?? [], body.replace(/\s+/g, '')]); rules.set(selector, owners);
    }
  }
  assert.ok(rules.size > 300, 'the sheets were read');
  // The same rule twice does no harm (the icon font).
  const shared = [...rules].filter(([, owners]) => new Set([...owners.values()].map(bodies => bodies.join(';'))).size > 1);
  assert.deepEqual(shared.map(([selector, owners]) => `${selector}: ${[...owners.keys()].sort().join(', ')}`), []);
});
