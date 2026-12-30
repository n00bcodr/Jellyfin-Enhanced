// On a TV with a browser from before Chromium 80 (LG from 2016, Samsung from 2017 on) JE's styles are put into older words still:
// client/src/core/dom/older-words.ts, which the loader for such browsers brings. old-engine-styles.test.mjs holds the styles to Chromium 80;
// this holds them to what the older ones can say, in four of them, which lack what the others lack too.
// je-test: with client-sources
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTranslation, isSafeRule } from '../../../client/src/core/dom/old-styles.ts';
import { olderWords, amount } from '../../../client/src/core/dom/older-words.ts';
import { clientProject } from '../guards/lib.mjs';
import { CSS_80, unknownParts } from '../helpers/chromium-80.mjs';
import { failsLate, knows, refusedParts, supportsIn } from '../helpers/older-chromium.mjs';
import { rules, selectors } from '../helpers/css-rules.mjs';
import { cssTexts } from './css-texts.mjs';

const WINDOW = { width: 1920, height: 1080, rem: 16 };
/** The translation as Chromium `version` has it. */
const translation = (version, valueOf = () => '', rtl = false) => createTranslation({ supports: supportsIn(version), rtl: () => rtl, older: olderWords(() => WINDOW, valueOf) });
/** The declarations of the last rule that `css` becomes. */
const said = (version, css, valueOf) => { const translate = translation(version, valueOf); return translate(css); };

/** What only looks or runs a little better where it is known; and what the row that stands in for a grid does another way. */
const LOOKS = new RegExp(`^(?:${[
  'accent-color', 'aspect-ratio', 'color-scheme', 'container(?:-type)?', 'content-visibility', 'contain(?:-intrinsic-height)?', 'overflow-clip-margin', 'forced-color-adjust', 'scrollbar-width',
  'text-decoration-(?:thickness|color|line|style)', 'text-underline-(?:offset|position)', 'text-wrap', 'backdrop-filter', '(?:overscroll-behavior|scroll-(?:margin|padding|snap)|border-(?:block|inline)|offset)[\\w-]*', 'scroll-behavior', 'overflow-anchor',
  'font-(?:variant|variation|feature|optical)[\\w-]*', 'hyphens', 'isolation', 'mix-blend-mode', '(?:min-|max-)?(?:inline|block)-size', 'caret-color', 'line-break', 'transform-box', 'text-(?:size-adjust|align-last)', 'writing-mode', 'text-orientation',
  'grid(?:-[\\w-]+)?', '(?:justify|place)-(?:items|self|content)',
].join('|')})$`);
const LOOK_VALUES = /^(?:position:sticky|overflow(?:-[xy])?:clip|display:flow-root|cursor:grab|translate:|transition:|width:|(?:background|border-image|(?:-webkit-)?mask)[\w-]*:.*conic-gradient)/;
/** These run before the translation does. */
const BEFORE_CORE = /^client\/src\/(?:admin\/|bootstrap\/|features\/chrome\/(?:splashscreen|login-image)\.ts)/;
const texts = () => cssTexts(clientProject()).filter(({ file, kind }) => kind !== 'cssText' && !BEFORE_CORE.test(file));

/** What such a browser leaves out of all of JE's styles after the translation. */
function lost(version, all) {
  const known = knows(version), translate = translation(version);
  for (const { css } of all) translate.note(css);
  return all.flatMap(({ file, line, kind, css }) => rules(translate(kind === 'sheet' ? css : `x{${css}}`).join('')).filter(([conditions]) => !conditions.some(c => /^@(?:container|supports|-moz)|forced-colors|high-contrast/.test(c))).flatMap(([conditions, selector, body]) => {
    if (selector.startsWith('@')) return [];
    const at = `${file}:${line} ${selector.slice(0, 80)}`, list = selectors(selector), steps = conditions.some(c => /keyframes/.test(c));
    const refused = steps || list.length < 2 ? [] : list.flatMap(one => refusedParts(version, one)).map(part => `${at}: ${part} costs ${list.length} selectors their rule`);
    const lines = body.split(/;(?![^(]*\))/).map(one => one.trim()).filter(Boolean).map(one => one.replace(/^([\w-]+)\s*:\s*/, '$1:'));
    return refused.concat(lines.filter((one, i) => {
      const name = one.split(':')[0];
      if (known(one) && !failsLate(version, one)) return false;
      if (name.startsWith('--') || /^-(?:webkit|moz|ms)-/.test(name) || LOOKS.test(name) || LOOK_VALUES.test(one) || !CSS_80.supports(`(${one})`)) return false;
      // (A gap is a margin of what stands in the box; for a grid it goes by its older name.)
      return !/gap$/.test(name) && !lines.some((other, k) => k !== i && [name, `-webkit-${name}`].includes(other.split(':')[0]) && known(other) && !failsLate(version, other));
    }).map(one => `${at} { ${one} }`));
  }));
}

for (const version of [38, 53, 63, 69]) test(`Chromium ${version} is told nothing of JE's styles that it does not know`, () => {
  const all = texts();
  assert.ok(all.length > 400, `only ${all.length} style texts were found`);
  assert.deepEqual(lost(version, all), []);
});

test('such a browser needs it: as it is written, and as Chromium 80 gets it, much is lost', () => {
  const only80 = createTranslation({ supports: supportsIn(38), rtl: () => false }), known = knows(38);
  const missing = texts().flatMap(({ kind, css }) => rules(only80(kind === 'sheet' ? css : `x{${css}}`).join('')).flatMap(([, , body]) => body.split(';').filter(one => one.includes(':') && !known(one))));
  assert.ok(missing.length > 1500, `only ${missing.length}`);
});

test('nobody from Chromium 80 on is told anything else than before', () => {
  assert.equal(olderWords(() => WINDOW, () => '')(CSS_80.supports), null);
});

test('a size is worked out as the browser would', () => {
  for (const [text, px] of [['12px', 12], ['50vw', 960], ['10vh', 108], ['2rem', 32], ['calc(1rem + 2 * (3px - 1px))', 20], ['calc(100vw / 4 - 10px)', 470], ['-4px', -4], ['100dvh', 1080], ['3', 3]]) assert.equal(amount(text, WINDOW), px, text);
  for (const text of ['var(--x)', 'auto', '1px 2px', 'calc(1px', '']) assert.ok(isNaN(amount(text, WINDOW)), text);
  for (const [css, expected] of [
    ['width:min(1040px, 94vw)', 'width:1040px'], ['width:clamp(24px, 6vw, 32px)', 'width:32px'], ['font-size:clamp(9px, 6.4cqw, 11.5px)', 'font-size:10.88px'],
    // What depends on the element: as wide as this, and no wider than its box; the one that counts, guessed.
    ['width:min(640px, 100%)', 'width:640px;max-width:100%'], ['height:max(0px, calc(100% - 12px))', 'height:calc(calc(100% - 12px))'], ['font-size:clamp(1em, 2.8vw, 1.4em)', 'font-size:calc(1.4em)'],
    ['height:calc(100vh - env(safe-area-inset-bottom, 0px))', 'height:calc(100vh - 0px)'], ['padding-top:env(safe-area-inset-top)', 'padding-top:0px'],
    ['color:#11223380', 'color:rgba(17,34,51,0.5)'], ['color:#fff8', 'color:rgba(255,255,255,0.53)'], ['color:rgba(1 2 3 / 40%)', 'color:rgba(1,2,3,0.4)'], ['color:rgb(1 2 3)', 'color:rgb(1,2,3)'],
    ['overflow-wrap:anywhere', 'overflow-wrap:break-word'],
  ]) assert.deepEqual(said(56, `.je-a{${css}}`), [`.je-a{${expected}}`], css);
});

test('a browser without variables gets their values, and says nothing where there is none', () => {
  const css = '.je-r{--je-x:4px;--je-ink:var(--jf-ink, 255 255 255)}.je-a{width:var(--je-x);height:var(--je-none, 2px);top:var(--je-none);color:rgba(var(--je-ink) / .5);left:calc(1px + calc(var(--je-x) * 2))}';
  assert.deepEqual(said(38, css), ['.je-r{}', '.je-a{width:4px;height:2px;color:rgba(255,255,255,.5);left:calc(1px + (4px * 2))}']);
  // One that has them keeps them; Jellyfin's own colour is what its theme says now, with commas.
  assert.deepEqual(said(53, css, name => name === '--jf-ink' ? '0 0 0' : ''), ['.je-r{--je-x:4px;--je-ink:0,0,0}', '.je-a{width:var(--je-x);height:var(--je-none, 2px);top:var(--je-none);color:rgba(var(--je-ink),.5);left:calc(1px + calc(var(--je-x) * 2))}']);
  assert.deepEqual(said(53, css, () => 'url(//elsewhere) red')[0], '.je-r{--je-x:4px;--je-ink:255,255,255}', 'what is no colour of three numbers is not taken over');
});

test('a gap is margins, and a margin adds to it, also where a variable would be handed down or is unknown', () => {
  const css = '.je-a{display:flex;gap:8px}.je-a>.je-b{margin-left:2px}';
  assert.deepEqual(said(38, css), ['.je-a{display:flex;gap:8px}', '.je-a>:not(:last-child),.je-a>[data-je-text]{margin-right:8px;}', '.je-a>.je-b{margin-left:2px}']);
  // (Between 57 and 65 a grid has a gap by its older name, and a row has none.)
  for (const version of [53, 56, 63, 69, 79]) assert.match(said(version, css).join(''), /--je-gap-right:8px;margin-right:var\(--je-right,8px\)!important/, `Chromium ${version}`);
});

test('a grid is a row that wraps, columns side by side or a pile', () => {
  const cards = said(53, '.je-a{display:grid;grid-template-columns:repeat(auto-fill, minmax(120px, 1fr))}');
  assert.deepEqual(cards.slice(0, 2), ['.je-a{display:flex;flex-wrap:wrap}', '.je-a>*{flex:1 1 120px;max-width:calc(120px*1.6)}']);
  assert.deepEqual(said(53, '.je-a{display:grid;grid-template-columns:70px 1fr auto}'), ['.je-a{display:flex}', '.je-a>:nth-child(1){flex:0 0 70px}', '.je-a>:nth-child(2){flex:1 1 0%;min-width:0}', '.je-a>:nth-child(3){flex:0 0 auto}']);
  assert.deepEqual(said(53, '.je-a{display:grid;place-items:center}'), ['.je-a{display:flex;flex-direction:column;justify-content:center;align-items:center;place-items:center}']);
  assert.deepEqual(said(63, '.je-a{display:grid;grid-template-columns:70px 1fr;gap:4px}'), ['.je-a{display:grid;grid-template-columns:70px 1fr;grid-gap:4px;gap:4px}']);
});

test("what Spoiler Guard and the others blur is blurred by the browser's older name for it", () => {
  assert.deepEqual(said(38, '.je-a{filter:blur(1em);user-select:none}'), ['.je-a{-webkit-filter:blur(1em);-webkit-user-select:none}']);
  assert.deepEqual(said(38, '@keyframes je-m{from{filter:blur(1px)}to{opacity:1}}'), ['@-webkit-keyframes je-m{{-webkit-filter:blur(1px)}{opacity:1}}'.replace('{{', '{from{').replace('}{', '}to{')]);
});

test('a condition that is unknown costs its own selector the rule, and no other', () => {
  assert.deepEqual(said(38, '.je-a:hover,.je-a:focus-within{top:0}'), ['.je-a:hover{top:0}', '.je-a:focus-within{top:0}']);
  assert.deepEqual(unknownParts('.je-a:focus-within'), []);
});

test('a style sheet that is broken becomes no rule that the browser itself would not have read in it', () => {
  for (const [css, expected] of [
    // What an open bracket holds goes on past a brace, and so does an address without quotes.
    ['.je-a{width:calc(1px}body{color:red}', []], ['.je-a{top:0} .je-b{background:url(}body{color:red}', ['.je-a{top:0}']], ['.je-a{background:url(a"b);top:0}.je-b{left:"0"}', ['.je-a{background:url(a"b);top:0}', '.je-b{left:"0"}']],
    // What ends with a semicolon before a selector belongs to it, unless it is an @import, and that comes first.
    ['gap:4px;body{color:red} .je-b{top:0}', ['.je-b{top:0}']], ['.je-a{top:0};body{color:red}', ['.je-a{top:0}']],
    ['@import "a.css";.je-a{top:0}', ['@import "a.css";', '.je-a{top:0}']], ['.je-a{top:0} @import "a.css";.je-b{top:0}', ['.je-a{top:0}', '.je-b{top:0}']],
  ]) for (const version of [38, 53, 79, 80]) assert.deepEqual(version < 80 ? said(version, css) : createTranslation({ supports: CSS_80.supports, rtl: () => false })(css), expected, `Chromium ${version}: ${css}`);
});

test("a box that scrolls is as high as what is in it, and a picture's shape is a height, where Chromium 38 makes nothing of either", () => {
  // In a window that has only a highest height, 38 begins with the 0 of `flex: 1` and stays there.
  assert.deepEqual(said(38, '.je-a{flex:1;overflow-y:auto;min-height:0}'), ['.je-a{flex:1 99999 auto;overflow-y:auto;min-height:0}']);
  assert.deepEqual(said(38, '.je-a{flex:1;min-width:0}'), ['.je-a{flex:1;min-width:0}']);
  assert.deepEqual(said(53, '.je-a{flex:1;overflow-y:auto}'), ['.je-a{flex:1;overflow-y:auto}']);
  // It says that it knows -webkit-aspect-ratio, and does nothing with it.
  const claims = condition => condition.startsWith('(-webkit-aspect-ratio:') || supportsIn(38)(condition);
  const translate = createTranslation({ supports: claims, rtl: () => false, older: olderWords(() => WINDOW, () => '') });
  assert.deepEqual(translate('.je-a{width:100%;aspect-ratio:2 / 3}'), ['.je-a{width:100%;aspect-ratio:2 / 3}', '.je-a::before{content:"";float:left;padding-top:150%}']);
});

test('a colour that JE sets by code for a whole window counts where there are no variables, if it is a colour', () => {
  const css = '.je-a{color:var(--je-mth-accent);background:var(--je-panel-box, #111);border-color:var(--je-tag-bg);top:0}';
  assert.deepEqual(said(38, css, name => ({ '--je-mth-accent': 'rgb(1, 2, 3)', '--je-panel-box': '#fff', '--je-tag-bg': 'red' })[name] ?? ''), ['.je-a{color:rgb(1, 2, 3);background:#fff;top:0}'], 'not that of one tag, for all tags');
  for (const other of ['red;top:9px', 'url(//elsewhere)', 'red}body{top:0', '"', 'var(--je-panel-box)']) assert.deepEqual(said(38, css, () => other), ['.je-a{background:#111;top:0}'], other);
});

test('what stands in quotes says nothing of the rule around it: the name of a tag may be any text', () => {
  const styles = version => version < 80 ? translation(version) : createTranslation({ supports: CSS_80.supports, rtl: () => false });
  for (const version of [38, 53, 63, 79, 80]) for (const label of ['::is(*{opacity:0}/* a)', ':is(a b,c)', 'a]>b', 'a::b', ':not(a b)', 'x) y(', "it's {", ';}*{', '/*', 'url(', 'var(--x)', '\\"', '\\\\', '--je-x:1px;']) {
    const quoted = `[data-je-custom="${label}"]`;
    assert.deepEqual(styles(version)(`.je-o .je-t${quoted}{top:0}`), [`.je-o .je-t${quoted}{top:0}`], `Chromium ${version}: ${label}`);
    const out = styles(version)(`.je-o .je-t${quoted}:is(.a,.b)::before{top:0}`);
    assert.deepEqual(out, ['.a', '.b'].map(one => `.je-o .je-t${quoted}${one}::before{top:0}`), `Chromium ${version}: ${label}`);
    assert.ok(out.every(isSafeRule));
  }
  // Nor does a variable that is set there count.
  assert.deepEqual(said(38, '.je-t[data-je-custom="--je-x:url(//a.b);"]{top:0} /* --je-x:url(//c.d) */ .je-a{background:var(--je-x, none)}')[1], '.je-a{background:none}');
});

test('a rule that is more than one, or that nothing ends, is not put on the page', () => {
  for (const rule of ['.je-a{top:0}', '.je-a[b="}{/*"]{content:"}"}', '@media all{.je-a{top:0}.je-b{top:0}}', '@import "a.css";', '.je-a{background:url(a/*b)}']) assert.ok(isSafeRule(rule), rule);
  for (const rule of ['.je-a{top:0}*{top:0}', '*{opacity:0}/* .je-a{top:0}', '.je-a{top:0', '.je-a{top:0;*{top:0}}', '.je-a{width:calc(1px}', '.je-a{content:"}', '.je-a{top:0}/* */']) assert.ok(!isSafeRule(rule), rule);
});

test('a grid keeps its measures: the least width with a comma in it, and the gap that another rule set', () => {
  assert.deepEqual(said(53, '.je-a{display:grid;grid-template-columns:repeat(auto-fill, minmax(min(var(--je-least, 340px), 100%), 1fr))}'), ['.je-a{display:flex;flex-wrap:wrap}', '.je-a>*{flex:1 1 calc(var(--je-least, 340px));max-width:calc(calc(var(--je-least, 340px))*1.6)}']);
  const all = said(53, '.je-a{display:grid;gap:8px;grid-template-columns:repeat(4, 1fr)} @media (max-width:420px){.je-a{grid-template-columns:repeat(2, 1fr)}}').join('\n');
  assert.match(all, /\.je-a>\*\{width:calc\(100%\/4 - 8px\)/);
  assert.match(all, /@media \(max-width:420px\)\{.*\.je-a>\*\{width:calc\(100%\/2 - 8px\)/);
});

test('a value that counts before all others does so only where it is set', () => {
  assert.deepEqual(said(38, '.je-a{--je-ring:#123456 !important} .je-b{outline:1px solid var(--je-ring)}')[1], '.je-b{outline:1px solid #123456}');
});

test('what is taken back is taken back under the name it was said by', () => {
  // (The one without the prefix is known, for a reference to an SVG alone, and is another property.)
  const css = '.je-a{clip-path:inset(50%);filter:blur(2px)} .je-a.on{clip-path:none;filter:none}';
  assert.deepEqual(said(38, css), ['.je-a{-webkit-clip-path:inset(50%);-webkit-filter:blur(2px)}', '.je-a.on{-webkit-clip-path:none;clip-path:none;-webkit-filter:none;filter:none}']);
  assert.deepEqual(said(53, css), ['.je-a{-webkit-clip-path:inset(50%);filter:blur(2px)}', '.je-a.on{-webkit-clip-path:none;clip-path:none;filter:none}']);
  assert.deepEqual(said(63, css), ['.je-a{clip-path:inset(50%);filter:blur(2px)}', '.je-a.on{clip-path:none;filter:none}']);
});
