// Style sheets as rules, and as a browser without :has() (Chrome before 105, Firefox before 121) reads them.

/** Style rules as [conditions, selector, declarations], conditions being the enclosing at-rule preludes. */
export function rules(css, conditions = []) {
  const out = [];
  let i = 0;
  if (!conditions.length) css = css.replace(/\/\*[\s\S]*?\*\//g, '');
  while (i < css.length) {
    const open = css.indexOf('{', i);
    if (open < 0) break;
    const prelude = css.slice(i, open).trim();
    let depth = 1, j = open + 1;
    for (; j < css.length && depth; j++) depth += css[j] === '{' ? 1 : css[j] === '}' ? -1 : 0;
    const body = css.slice(open + 1, j - 1);
    if (prelude.startsWith('@')) out.push(...rules(body, [...conditions, prelude]));
    else out.push([conditions, prelude.replace(/\s+/g, ' '), body.replace(/\s+/g, ' ').trim()]);
    i = j;
  }
  return out;
}

/** What a browser without :has() applies: rules without it in their selector, including the no-:has() blocks. */
export const withoutHas = all => all.filter(([conditions, selector]) => !selector.includes(':has(')
  && conditions.every(c => !c.startsWith('@supports') || c === '@supports not selector(:has(*))'));

/** The selectors of a list, split at its own commas (not those inside parentheses or brackets). */
export function selectors(list) {
  const out = [''];
  let depth = 0;
  for (const c of list) {
    depth += c === '(' || c === '[' ? 1 : c === ')' || c === ']' ? -1 : 0;
    if (c === ',' && !depth) out.push(''); else out[out.length - 1] += c;
  }
  return out.map(s => s.trim());
}

/** Selectors without :has() that such a browser loses because one beside them in the list has it, and nothing states them again. */
export function lostBesideHas(css) {
  const all = rules(css);
  const kept = withoutHas(all);
  const media = conditions => conditions.filter(c => !c.startsWith('@supports')).join();
  return all.filter(([, selector]) => selector.includes(':has(')).flatMap(([conditions, list, body]) => selectors(list)
    .filter(s => !s.includes(':has(') && !kept.some(([c, l, b]) => b === body && media(c) === media(conditions) && selectors(l).includes(s))));
}

/** The parts of a selector (or a list) between the given separators, at its own level: not inside parentheses, brackets or quotes. */
function partsOf(text, separators) {
  const out = [''];
  let depth = 0, quote = '';
  for (const c of text) {
    if (quote) { if (c === quote) quote = ''; } else if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (!depth && separators.includes(c)) { out.push(''); continue; }
    out[out.length - 1] += c;
  }
  return out.map(part => part.trim()).filter(Boolean);
}

/**
 * Whether a browser can look a selector up by something its last part asks for: a class, id, attribute or element name, on its own
 * or as the one thing in an :is() or :where(). Any other rule is tried on every element of the page, whatever stands before it.
 */
export function isIndexed(selector) {
  const last = partsOf(selector, ' >+~').at(-1) ?? '';
  if (/^[a-z]/i.test(last)) return true;
  const inner = [];
  let own = '', depth = 0;
  for (const c of last) {
    if (c === '(' && !depth++) { inner.push([/:([\w-]+)$/.exec(own)?.[1], '']); continue; }
    if (c === ')' && !--depth) continue;
    if (depth) inner.at(-1)[1] += c; else own += c;
  }
  return /[.#[]/.test(own) || inner.some(([name, list]) => (name === 'is' || name === 'where') && partsOf(list, ',').length === 1 && isIndexed(list));
}

/**
 * What stands in the :has() parts of a selector and makes Chromium check every :has() of the page again for each element that comes
 * or goes: a :not(), an attribute, or a part that names no class, id or element (`*`, a pseudo-class alone). Classes, ids and
 * element names are looked up instead: only an element that has one of them is.
 */
export function watchesEverything(selector) {
  const out = [];
  for (let at = selector.indexOf(':has('); at >= 0; at = selector.indexOf(':has(', at + 1)) {
    let end = at + 4, depth = 0;
    do { depth += selector[end] === '(' ? 1 : selector[end] === ')' ? -1 : 0; end++; } while (depth && end < selector.length);
    const inside = selector.slice(at + 5, end - 1);
    if (/:not\(|\[|\*/.test(inside) || partsOf(inside, ' >+~,').some(part => !/^[a-z.#]/i.test(part))) out.push(inside);
  }
  return out;
}
