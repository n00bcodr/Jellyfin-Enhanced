// What a browser from before Chromium 80 knows of a style: LG's TVs of 2016 (38) to 2021 (79). Which properties each lacks was read from
// real builds of them (older-chromium-properties.txt: after a version, what came with it); of values and selectors this lists what JE uses.
import { readFileSync } from 'node:fs';
import { knowsProperty, unknownValue } from './chromium-80.mjs';

const since = new Map(readFileSync(new URL('./older-chromium-properties.txt', import.meta.url), 'utf8').split(/^(?=\d+:$)/m)
  .flatMap(part => { const [version, ...names] = part.split(/:?\s+/).filter(Boolean); return names.map(name => [name, +version]); }));
/** The first of the versions tried here that reads such a value. */
const VALUES = [
  [79, /\b(?:min|max|clamp)\(/], [69, /\benv\(|conic-gradient\(/], [80, /^overflow-wrap:anywhere/], [63, /#(?:[\da-f]{8}|[\da-f]{4})\b/i],
  [69, /\brgba?\(\s*\d+\s+\d|\brgba?\([^()]*\//], [53, /\bvar\(|^--|calc\((?:[^()]|\([^()]*\))*calc\(/], [47, /^(?:min-|max-)?(?:width|height):(?:fit|max|min)-content/],
  [63, /^display:(?:inline-)?(?:grid|flow-root)/], [69, /^display:contents/], [56, /^position:sticky/], [63, /^(?:align|justify)-[a-z]+:(?:start|end)\b/],
  [53, /^filter:(?!none|url)/], [56, /^clip-path:(?!none|url)/], [53, /^writing-mode:(?:vertical|horizontal)/],
];
/** Whether Chromium `version` takes a declaration when it reads the style. */
export const knows = version => declaration => {
  const [, name = '', value = ''] = /^\s*([\w-]+)\s*:\s*([^]*?)\s*(?:!important)?\s*$/.exec(declaration) ?? [], text = `${name}:${value}`;
  const later = VALUES.filter(([from]) => from > version).filter(([, says]) => says.test(text));
  if ((since.get(name) ?? 0) > version || (!name.startsWith('--') && !knowsProperty(name))) return false;
  // (Something with a variable in it is taken as it is.)
  return !later.length || (version >= 53 && /\bvar\(/.test(value) && !later.some(([, says]) => says.test(`${name}:`)));
};
/** What it says when it is asked: `CSS.supports('(inset:0)')`. */
export const supportsIn = version => condition => !condition.startsWith('selector') && knows(version)(condition.replace(/^\(|\)$/g, ''))
  && !(!/\bvar\(/.test(condition) && unknownValue(...condition.replace(/^\(|\)$/g, '').split(/:\s*/)));
/** What it finds out only when a box is drawn, and then the property has no value at all. */
export const failsLate = (version, declaration) => version >= 53 && /\bvar\(/.test(declaration)
  && VALUES.some(([from, says]) => from > version && from !== 53 && says.test(declaration.replace(/\s*:\s*/, ':').replace(/\bvar\((?:[^()]|\([^()]*\))*\)/g, '1,1,1')));
/** Parts of a selector that cost it the whole rule, with everything else in the list. */
export const refusedParts = (version, selector) => [[63, /:focus-within/], [63, /::placeholder/], [53, /\[[^\]]*\si\]/], [47, /:placeholder-shown/]].filter(([from, says]) => from > version && says.test(selector.replace(/::-webkit-[\w-]+/g, ''))).map(([, says]) => says.source);
