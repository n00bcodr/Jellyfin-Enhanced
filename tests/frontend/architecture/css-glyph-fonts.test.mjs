// Jellyfin's font list names one Noto Sans for most of the world and then five for Chinese, Japanese and Korean, each in a
// hundred files. For the first glyph that is not in the first one (an arrow, a star, an emoji) the browser looks through all
// of them before it draws: about half a second for each weight on Linux. A glyph JE draws from a stylesheet therefore
// names a font family of its own. (Glyphs in texts: see features/shared/icons.ts.)
// je-test: with client-sources
import test from 'node:test';
import assert from 'node:assert/strict';
import { listSources, readSource } from './scan.mjs';

/** Whether Jellyfin's first web font has a character: Latin, Greek, Cyrillic, Devanagari, general punctuation, currency. */
function inFirstFont(code) {
  return code < 0x250 || code >= 0x370 && code <= 0x52f || code >= 0x900 && code <= 0x97f || code >= 0x1e00 && code <= 0x206f
    || code >= 0x20a0 && code <= 0x20cf || [0x2074, 0x2113, 0x2116, 0x2122, 0x2191, 0x2193, 0x2212, 0x2215].includes(code);
}
/** The rules of a source whose `content` has such a glyph and that name no font family. */
function strayGlyphs(text) {
  const stray = [];
  for (const [rule, body] of text.matchAll(/\{([^{}]*\bcontent:\s*(?:'[^']*'|"[^"]*")[^{}]*)\}/g)) {
    const shown = /\bcontent:\s*(?:'([^']*)'|"([^"]*)")/.exec(body);
    const glyphs = (shown[1] ?? shown[2]).replace(/\\{1,2}([0-9a-f]{4,6})\s?/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)));
    if ([...glyphs].some(glyph => !inFirstFont(glyph.codePointAt(0))) && !/\bfont-family:/.test(body)) stray.push(rule.replace(/\s+/g, ' ').slice(0, 160));
  }
  return stray;
}

test('the scan finds a glyph that names no family, written out or escaped, and lets the others be', () => {
  assert.equal(strayGlyphs(".a::after { content: '▼'; } .b::after { content: \"\\\\2192\"; }").length, 2);
  assert.deepEqual(strayGlyphs(".a::after { content: '▼'; font-family: sans-serif; } .b::after { content: '•'; } .c { content: ''; }"), []);
});

/** The stylesheets in a source: the file itself, or each text between backticks. */
const sheets = (file, text) => file.endsWith('.css') ? [text] : text.match(/`[^`]*`/g) ?? [];

test('a stylesheet that brings fonts has no rule for a width: turning a phone would lay out the whole page for it', () => {
  const both = listSources(['.ts', '.css']).filter(file => sheets(file, readSource(file)).some(css => css.includes('@font-face') && /@media|@container/.test(css)));
  assert.deepEqual(both, [], 'the browser reads a sheet anew when one of its widths is crossed, and takes the fonts in it for new ones');
});

test('every glyph of a stylesheet that is not in Jellyfin\'s first web font names a family of its own', () => {
  const stray = listSources(['.ts', '.css']).flatMap(file => strayGlyphs(readSource(file)).map(rule => `${file}: ${rule}`));
  assert.deepEqual(stray, []);
});
