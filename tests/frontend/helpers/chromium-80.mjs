// What Chromium 80, the oldest browser that JE promises to look right in, knows of a style. Its property names were read from
// the browser itself; of values and selectors this lists what came after it, as far as a style sheet of today would use it.
import { readFileSync } from 'node:fs';
import { selectors } from './css-rules.mjs';
import { refusedBefore88 } from './old-selectors.mjs';

const PROPERTIES = new Set(readFileSync(new URL('./chromium-80-properties.txt', import.meta.url), 'utf8').split(/\s+/));
/** Units and functions since, and words that a property knows since. */
const VALUE = /[\d.](?:[dsl]v[hwib]|cq[a-z]+|r?lh|r?cap|r?ic|rex|rch)\b|(?:^|[\s(,])(?:color-mix|round|mod|rem|sin|cos|tan|asin|acos|atan2?|pow|sqrt|hypot|log|exp|abs|sign|linear|light-dark|oklch|oklab|lab|lch|hwb|color|image-set|anchor)\(/;
const WORD = /^(?:overflow(?:-[xy])?:\s*clip|text-decoration:.*\d|[\w-]+:\s*revert)/;
/** Every pseudo-class and pseudo-element of 80 that a style of JE could want. */
const PSEUDO = /^(?::(?:-webkit-any|active|any-link|checked|default|disabled|empty|enabled|(?:first|last|only)-(?:child|of-type)|focus|focus-within|fullscreen|hover|indeterminate|invalid|lang|link|not|nth-(?:last-)?(?:child|of-type)|optional|placeholder-shown|read-only|read-write|required|root|target|valid|visited)|::(?:before|after|cue|first-letter|first-line|placeholder|selection|-webkit-[\w-]+))$/;

/** Whether it knows a declaration, as `CSS.supports('(inset:0)')` answers: what has a variable in it is taken as it is. */
export function knowsDeclaration(declaration) {
  const [, name = '', value = ''] = /^\s*([\w-]+)\s*:\s*([^]*)$/.exec(declaration) ?? [];
  return name.startsWith('--') || (PROPERTIES.has(name) && (/var\(/.test(value) || !unknownValue(name, value)));
}
/** Whether a declaration has a value it does not know. With a variable it finds that out too late, and the property has no value at all. */
export const unknownValue = (name, value) => VALUE.test(value) || WORD.test(`${name}:${value}`);
export const knowsProperty = name => name.startsWith('--') || PROPERTIES.has(name);

/** The pseudo-classes and pseudo-elements of a selector that it does not know, and a `:not()` with more in it than one condition. */
export function unknownParts(selector) {
  const text = selector.replace(/"[^"]*"|'[^']*'/g, '""');
  return [...text.matchAll(/::?-?[a-z][\w-]*/g)].map(([part]) => part).filter(part => !PSEUDO.test(part)).concat(refusedBefore88(text.replace(/:(?:is|where|has)\(/g, ':lang(')) ? [':not(more than one condition)'] : []);
}

/** What stands in the brackets of each such function in a selector, one text for each entry of its list. */
function insideOf(selector, functions) {
  return [...selector.matchAll(new RegExp(`:(${functions})\\(`, 'g'))].map(({ 0: open, 1: name, index }) => {
    let end = index + open.length;
    for (let depth = 1; depth; end++) depth += { '(': 1, ')': -1 }[selector[end]] ?? 0;
    return { name, index, end, list: selectors(selector.slice(index + open.length, end - 1)) };
  });
}

/** The paths in the `:not()` of a selector: it has no word for "nothing around it is such a one", and the translation leaves that out. */
export const pathsInNot = selector => insideOf(selector, 'not').flatMap(({ list }) => list).filter(one => /[\s>+~]/.test(one.replace(/\[[^\]]*\]|\([^]*\)/g, 'x').trim()));

/** How much a selector weighs, as `ids,classes,names`: `:is()`, `:not()` and `:has()` what the heaviest in them does, `:where()` nothing, `:-webkit-any()` a class (tried in Chromium 80 and 86). */
export function weightOf(selector) {
  const count = text => {
    const [first] = insideOf(text, 'is|where|not|has|-webkit-any');
    if (!first) {
      const plain = text.replace(/\[[^\]]*\]/g, '.x').replace(/\([^()]*\)/g, ''), many = mark => plain.match(mark)?.length ?? 0;
      return [many(/#[\w-]+/g), many(/\.[\w-]+/g) + many(/(?:^|[^:]):[\w-]+/g), many(/::[\w-]+/g) + many(/(?:^|[\s>+~])[a-z][\w-]*/gi)];
    }
    const within = first.name === 'where' ? [0, 0, 0] : first.name === '-webkit-any' ? [0, 1, 0] : first.list.map(count).sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2])[0];
    return count(text.slice(0, first.index) + text.slice(first.end)).map((n, i) => n + within[i]);
  };
  return count(selector.replace(/"[^"]*"|'[^']*'/g, '""')).join();
}

/** `CSS` of a page in Chromium 80: `selector(…)` came with 83. */
export const CSS_80 = {
  escape: text => String(text),
  supports: (...asked) => asked.length === 2 ? knowsDeclaration(asked.join(':')) : /^\((.*)\)$/.test(asked[0]) && knowsDeclaration(asked[0].slice(1, -1)),
};
